import type { ExpiredWait } from "@diddaemon/client/issuer";
import { createQueue, type Operation } from "effection";
import { saidOf, type IssuerDefinition } from "../src/core/index.ts";
import { DiddaemonError, type IssuerConnection, type RemoteCredential } from "../src/server/diddaemon.ts";
import { openSqliteStore, type Person } from "../src/server/store.ts";

/** SAIDified schema bytes with string attributes; `{a: {b: ...}}` nests. */
export function schemaBytes(title: string, attributes: Record<string, unknown>): Uint8Array {
  const props = (spec: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(spec).map(([key, value]) =>
        value === "string"
          ? [key, { type: "string" }]
          : [key, { type: "object", properties: props(value as Record<string, unknown>), required: Object.keys(value as object), additionalProperties: false }],
      ),
    );
  const block = {
    type: "object",
    properties: { d: { type: "string" }, i: { type: "string" }, dt: { type: "string" }, ...props(attributes) },
    required: ["d", "i", "dt", ...Object.keys(attributes)],
    additionalProperties: false,
  };
  const draft = {
    $id: "",
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title,
    type: "object",
    properties: { v: { type: "string" }, d: { type: "string" }, i: { type: "string" }, s: { type: "string" }, a: { oneOf: [{ type: "string" }, block] } },
    additionalProperties: false,
  };
  const said = saidOf(draft);
  return new TextEncoder().encode(JSON.stringify({ ...draft, $id: said }));
}

const idOf = (raw: Uint8Array) => (JSON.parse(new TextDecoder().decode(raw)) as { $id: string }).$id;

export const SCHEMAS = {
  permit: schemaBytes("Permit", { holderName: "string", permitNumber: "string" }),
  residence: schemaBytes("Residence", { holderName: "string", address: { street: "string", city: "string" } }),
  license: schemaBytes("License", { holderName: "string", licenseClass: "string" }),
};

export function definition(): IssuerDefinition {
  return {
    id: "example",
    brand: { name: "Example State", notice: "A demonstration. Not a government service." },
    theme: {
      brand: "#1b4d3e", brandText: "#ffffff", accent: "#c8553d", accentText: "#ffffff", page: "#f6f5f1",
      surface: "#ffffff", text: "#1d1d1b", muted: "#5b5b57", border: "#d9d6cc", card: "#1b4d3e",
      cardText: "#ffffff", footer: "#3d3d3a", footerText: "#ffffff", danger: "#a4262c", success: "#1e7b34", focus: "#f2b705", radius: "12px",
      font: "system-ui, sans-serif", headingFont: "Georgia, serif",
    },
    categories: [
      { id: "permits", title: "Permits", icon: "document", blurb: "Permits and licenses.", departments: ["permits-office"] },
      { id: "living", title: "Living here", icon: "home", blurb: "Where you live.", departments: ["records"] },
      { id: "parks", title: "Parks", icon: "leaf", blurb: "Outdoors.", departments: [] },
    ],
    departments: [
      { id: "permits-office", name: "Permits Office", blurb: "Issues permits.", offerings: ["permit", "license"] },
      { id: "records", name: "Records Office", blurb: "Keeps records.", offerings: ["residence"] },
    ],
    offerings: [
      { id: "permit", title: "Permit", schema: idOf(SCHEMAS.permit), summary: "A permit.", fields: [
        { key: "holderName", label: "Name" }, { key: "permitNumber", label: "Permit number" }] },
      { id: "residence", title: "Residence", schema: idOf(SCHEMAS.residence), summary: "Where you live.", fields: [
        { key: "holderName", label: "Name" }, { key: "address.street", label: "Street" }, { key: "address.city", label: "City" }] },
      { id: "license", title: "License", schema: idOf(SCHEMAS.license), summary: "A license.", fields: [
        { key: "holderName", label: "Name" }, { key: "licenseClass", label: "Class" }] },
    ],
    sets: [{ id: "everything", title: "Everything", summary: "All three.", offerings: ["permit", "residence", "license"] }],
  };
}

export const PEOPLE: Person[] = [
  {
    id: "ana", email: "ana@example.test", displayName: "Ana Example",
    records: {
      permit: { holderName: "Ana Example", permitNumber: "P-1" },
      residence: { holderName: "Ana Example", "address.street": "1 Main St", "address.city": "Springfield" },
      license: { holderName: "Ana Example", licenseClass: "C" },
    },
  },
  {
    id: "ben", email: "ben@example.test", displayName: "Ben Example",
    records: { permit: { holderName: "Ben Example", permitNumber: "P-2" } },
  },
];

export function store(path = ":memory:") {
  const db = openSqliteStore(path);
  db.importPeople(PEOPLE);
  return db;
}

interface FakeOp {
  state: RemoteCredential["state"];
  reason: string | null;
  expiredPhase: RemoteCredential["expiredPhase"];
  said: string | null;
  schema: string;
  recipient: unknown;
  attributes: Record<string, unknown>;
}

/** The OOBI the fake discovers for an email. */
export const walletOobi = (email: string) => `http://wallets.test/oobi/E${email}/agent`;

/**
 * diddaemon's issuer API, in memory. Issue calls can be held until released, and failures are
 * scripted per schema.
 */
export class FakeDiddaemon implements IssuerConnection {
  readonly aid = "EFakeIssuerAid0000000000000000000000000000000";
  readonly ops = new Map<string, FakeOp>();
  readonly issueCalls: string[] = [];
  readonly revokeCalls: string[] = [];
  readonly discoverCalls: { email: string; tenant?: string }[] = [];
  /** Emails with no wallet. */
  readonly unknown = new Set<string>();
  listCalls = 0;
  /** Thrown by issue for a schema, once per entry. */
  readonly failures = new Map<string, DiddaemonError[]>();
  down = false;
  hold = false;
  #released = createQueue<void, never>();
  #arrived = createQueue<string, never>();

  *discover(by: { email: string; tenant?: string }): Operation<{ aid: string; oobi: string }> {
    this.discoverCalls.push(by);
    if (this.down) throw new DiddaemonError(0, "unreachable");
    if (this.unknown.has(by.email)) throw new DiddaemonError(404, "no_holder");
    return { aid: `E${by.email}`, oobi: walletOobi(by.email) };
  }

  *issue(input: Parameters<IssuerConnection["issue"]>[0]): Operation<void> {
    this.issueCalls.push(input.operationId);
    this.#arrived.add(input.operationId);
    if (this.hold) yield* this.#released.next();
    if (this.down) throw new DiddaemonError(0, "unreachable");
    const scripted = this.failures.get(input.schema)?.shift();
    if (scripted) throw scripted;
    // The same operation id again is the same issuance.
    if (this.ops.has(input.operationId)) return;
    this.ops.set(input.operationId, {
      state: "pending", reason: null, expiredPhase: null, said: null, schema: input.schema, recipient: input.recipient, attributes: input.attributes,
    });
  }

  *list(): Operation<RemoteCredential[]> {
    this.listCalls++;
    if (this.down) throw new DiddaemonError(0, "unreachable");
    return [...this.ops].map(([operationId, op]) => ({ operationId, state: op.state, reason: op.reason, expiredPhase: op.expiredPhase, said: op.said }));
  }

  *revoke(operationId: string): Operation<void> {
    this.revokeCalls.push(operationId);
    if (this.down) throw new DiddaemonError(0, "unreachable");
    const op = this.ops.get(operationId);
    if (!op) throw new DiddaemonError(404, "not_found");
    if (op.state !== "issued") throw new DiddaemonError(409, "not_issued");
    op.state = "revoking";
  }

  /** The holder's wallet accepted: the credential is issued. */
  accept(operationId: string) {
    const op = this.ops.get(operationId)!;
    op.state = "issued";
    op.said = `ECred${operationId.replace(/[^A-Za-z0-9]/g, "").padEnd(39, "0").slice(0, 39)}`;
  }
  acceptAll() {
    for (const [id, op] of this.ops) if (op.state === "pending") this.accept(id);
  }
  /** The offer ran out of time while it still waited for `phase`. */
  expire(operationId: string, phase: ExpiredWait) {
    this.fail(operationId, "Issuance expired: the Grant's exchange deadline passed");
    this.ops.get(operationId)!.expiredPhase = phase;
  }
  fail(operationId: string, reason: string) {
    const op = this.ops.get(operationId)!;
    op.state = "failed";
    op.reason = reason;
  }
  finishRevocations() {
    for (const op of this.ops.values()) if (op.state === "revoking") op.state = "revoked";
  }
  /** Let one held issue call continue. */
  release() {
    this.#released.add();
  }
  /** Wait until an issue call arrives. */
  *arrived(): Operation<string> {
    return (yield* this.#arrived.next()).value;
  }
}
