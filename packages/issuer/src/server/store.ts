import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { FailureCode, IssuanceState } from "../core/batch.ts";

/** A person the issuer holds records for. */
export interface Person {
  id: string;
  /** The email of the person's wallet: where credentials go. */
  email: string;
  displayName: string;
  /** The record behind each offering, as flat `key: value` strings; see `Field.key`. */
  records: Record<string, Record<string, string>>;
}

/** Where people and their records come from. */
export interface RecordSource {
  person(id: string): Person | null;
  personByEmail(email: string): Person | null;
  people(): Person[];
}

export interface BatchRow {
  id: string;
  personId: string;
  /** The set or offering id. */
  request: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface IssuanceRow {
  /** A UUID, and also the diddaemon operation id, so a repeated submission is the same operation. */
  id: string;
  batchId: string;
  personId: string;
  offering: string;
  schema: string;
  state: IssuanceState;
  failure: FailureCode | null;
  reason: string | null;
  said: string | null;
  /** diddaemon accepted the operation. A pending issuance not yet submitted is sent on restart. */
  submitted: boolean;
  createdAt: string;
  updatedAt: string;
}

export type IssuancePatch = Partial<Pick<IssuanceRow, "state" | "failure" | "reason" | "said" | "submitted">>;

/**
 * Batches and issuances. Every method is synchronous and atomic, so a check and the write it
 * guards cannot interleave with another request.
 */
export interface IssuanceStore {
  batch(id: string): BatchRow | null;
  batchByKey(personId: string, idempotencyKey: string): BatchRow | null;
  /** Insert a batch and its issuances together. */
  createBatch(batch: BatchRow, issuances: IssuanceRow[]): void;
  issuance(id: string): IssuanceRow | null;
  /** Current issuances (not replaced by a retry), oldest first. */
  issuancesOfBatch(batchId: string): IssuanceRow[];
  issuancesOfPerson(personId: string): IssuanceRow[];
  issuances(): IssuanceRow[];
  updateIssuance(id: string, patch: IssuancePatch, at: string): void;
  /** Replace a failed issuance with a new attempt in the same batch. */
  replaceIssuance(oldId: string, next: IssuanceRow): void;
  /** Submitted and still changing at diddaemon: pending or revoking. */
  open(): IssuanceRow[];
  /** Pending but never accepted by diddaemon. */
  unsubmitted(): IssuanceRow[];
}

export interface SqliteStore extends IssuanceStore, RecordSource {
  /** Insert or update people by id. */
  importPeople(people: Person[]): void;
  close(): void;
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? null : String(value));

const toIssuance = (row: Row): IssuanceRow => ({
  id: String(row.id),
  batchId: String(row.batch_id),
  personId: String(row.person_id),
  offering: String(row.offering),
  schema: String(row.schema),
  state: row.state as IssuanceState,
  failure: str(row.failure) as FailureCode | null,
  reason: str(row.reason),
  said: str(row.said),
  submitted: Number(row.submitted) === 1,
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
});
const toBatch = (row: Row): BatchRow => ({
  id: String(row.id),
  personId: String(row.person_id),
  request: String(row.request),
  idempotencyKey: String(row.idem_key),
  createdAt: String(row.created_at),
});
const toPerson = (row: Row): Person => ({
  id: String(row.id),
  email: String(row.email),
  displayName: String(row.display_name),
  records: JSON.parse(String(row.records)) as Person["records"],
});

/** The default store: one SQLite file (or `:memory:`) for people, batches and issuances. */
export function openSqliteStore(path: string): SqliteStore {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL, records TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY, person_id TEXT NOT NULL, request TEXT NOT NULL,
      idem_key TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (person_id, idem_key));
    CREATE TABLE IF NOT EXISTS issuances (
      id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches(id), person_id TEXT NOT NULL,
      offering TEXT NOT NULL, schema TEXT NOT NULL, state TEXT NOT NULL, failure TEXT, reason TEXT,
      said TEXT, submitted INTEGER NOT NULL DEFAULT 0, replaced_by TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS issuances_person ON issuances(person_id);
    CREATE INDEX IF NOT EXISTS issuances_batch ON issuances(batch_id);
  `);
  const current = "replaced_by IS NULL";
  const all = (sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as Row[];
  const one = (sql: string, ...args: (string | number)[]) => (db.prepare(sql).get(...args) as Row | undefined) ?? null;
  const insertIssuance = db.prepare(
    `INSERT INTO issuances (id, batch_id, person_id, offering, schema, state, failure, reason, said, submitted, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const addIssuance = (row: IssuanceRow) =>
    insertIssuance.run(row.id, row.batchId, row.personId, row.offering, row.schema, row.state, row.failure,
      row.reason, row.said, row.submitted ? 1 : 0, row.createdAt, row.updatedAt);
  const transaction = (body: () => void) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      body();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  const order = "ORDER BY created_at, rowid";

  return {
    person: (id) => {
      const row = one("SELECT * FROM people WHERE id = ?", id);
      return row ? toPerson(row) : null;
    },
    personByEmail: (email) => {
      const row = one("SELECT * FROM people WHERE email = ?", email.trim());
      return row ? toPerson(row) : null;
    },
    people: () => all("SELECT * FROM people ORDER BY display_name").map(toPerson),
    importPeople(people) {
      const upsert = db.prepare(
        `INSERT INTO people (id, email, display_name, records) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET email = excluded.email, display_name = excluded.display_name, records = excluded.records`,
      );
      transaction(() => {
        for (const person of people) upsert.run(person.id, person.email, person.displayName, JSON.stringify(person.records));
      });
    },
    batch: (id) => {
      const row = one("SELECT * FROM batches WHERE id = ?", id);
      return row ? toBatch(row) : null;
    },
    batchByKey: (personId, key) => {
      const row = one("SELECT * FROM batches WHERE person_id = ? AND idem_key = ?", personId, key);
      return row ? toBatch(row) : null;
    },
    createBatch(batch, issuances) {
      transaction(() => {
        db.prepare("INSERT INTO batches (id, person_id, request, idem_key, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(batch.id, batch.personId, batch.request, batch.idempotencyKey, batch.createdAt);
        for (const row of issuances) addIssuance(row);
      });
    },
    issuance: (id) => {
      const row = one("SELECT * FROM issuances WHERE id = ?", id);
      return row ? toIssuance(row) : null;
    },
    issuancesOfBatch: (batchId) => all(`SELECT * FROM issuances WHERE batch_id = ? AND ${current} ${order}`, batchId).map(toIssuance),
    issuancesOfPerson: (personId) => all(`SELECT * FROM issuances WHERE person_id = ? AND ${current} ${order}`, personId).map(toIssuance),
    issuances: () => all(`SELECT * FROM issuances WHERE ${current} ${order}`).map(toIssuance),
    updateIssuance(id, patch, at) {
      const sets: string[] = [];
      const args: (string | number | null)[] = [];
      for (const [key, value] of Object.entries(patch)) {
        sets.push(`${key} = ?`);
        args.push(key === "submitted" ? (value ? 1 : 0) : (value as string | null));
      }
      if (!sets.length) return;
      db.prepare(`UPDATE issuances SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...args, at, id);
    },
    replaceIssuance(oldId, next) {
      transaction(() => {
        addIssuance(next);
        db.prepare("UPDATE issuances SET replaced_by = ? WHERE id = ?").run(next.id, oldId);
      });
    },
    open: () =>
      all(`SELECT * FROM issuances WHERE ${current} AND ((state = 'pending' AND submitted = 1) OR state = 'revoking') ${order}`).map(toIssuance),
    unsubmitted: () => all(`SELECT * FROM issuances WHERE ${current} AND state = 'pending' AND submitted = 0 ${order}`).map(toIssuance),
    close: () => db.close(),
  };
}

/** Read people from seed JSON: `{ "people": [Person, ...] }`. */
export function parsePeople(json: unknown): Person[] {
  const list = (json as { people?: unknown })?.people;
  if (!Array.isArray(list)) throw new Error("A seed file holds { people: [...] }");
  return list.map((item, index) => {
    const person = item as Partial<Person>;
    const at = `people[${index}]`;
    for (const key of ["id", "email", "displayName"] as const)
      if (typeof person[key] !== "string" || !person[key]) throw new Error(`${at}.${key} is required`);
    if (!person.records || typeof person.records !== "object") throw new Error(`${at}.records is required`);
    for (const [offering, record] of Object.entries(person.records))
      for (const [key, value] of Object.entries(record ?? {}))
        if (typeof value !== "string") throw new Error(`${at}.records.${offering}.${key} must be a string`);
    return person as Person;
  });
}
