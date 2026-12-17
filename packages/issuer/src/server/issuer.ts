import { useScope, type Operation } from "effection";
import {
  assertDefinition,
  checkSchema,
  DefinitionError,
  schemaFieldProblems,
  type IssuerDefinition,
} from "../core/index.ts";
import { connectDiddaemon, type DiddaemonLogin } from "./connect.ts";
import type { IssuerConnection } from "./diddaemon.ts";
import { createHandler, type RequestInfo } from "./http.ts";
import { useRunner, type Runner, type RunnerOptions } from "./runner.ts";
import type { IssuanceStore, RecordSource } from "./store.ts";

export type DiddaemonOptions = (DiddaemonLogin | { connection: IssuerConnection }) & {
  /** The tenant the holders' wallets are in, when it is not the issuer's. */
  holderTenant?: string;
};

export interface IssuerOptions {
  definition: IssuerDefinition;
  /** The raw bytes of every offering's SAIDified schema. */
  schemas: Uint8Array[];
  diddaemon: DiddaemonOptions;
  records: RecordSource;
  store: IssuanceStore;
  /** Signs session cookies; at least 32 characters. */
  sessionSecret: string;
  /** The residents' passcode gate. `null` turns the gate off. */
  passcode: string | null;
  staffPasscode: string;
  /** Where the issuer is mounted, such as `/issuer`. Default: the root. */
  basePath?: string;
  /** Behind a reverse proxy: trust its forwarded address, host and scheme. */
  trustProxy?: boolean;
  /** Serves the app's pages and files once the gate is open. */
  assets?: (request: Request) => Promise<Response>;
  /** Where residents open or create their wallet: an http(s) URL. */
  walletUrl?: string | null;
  runner?: Pick<RunnerOptions, "capacity" | "workers" | "pollEvery">;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface Issuer {
  readonly definition: IssuerDefinition;
  /** The issuer's root AID. */
  readonly aid: string;
  readonly runner: Runner;
  /** Mount in any fetch-style server; the Node server passes the client's address. */
  fetch(request: Request, info?: RequestInfo): Promise<Response>;
}

/** Every problem with the definition, its schemas and the records behind it. */
export function bootProblems(definition: IssuerDefinition, schemas: Uint8Array[], records: RecordSource): {
  problems: string[];
  bySaid: Map<string, Uint8Array>;
} {
  const problems: string[] = [];
  const bySaid = new Map<string, Uint8Array>();
  const parsed = new Map<string, Record<string, unknown>>();
  for (const raw of schemas) {
    const check = checkSchema(raw);
    if (check.problems.length || !check.said || !check.schema) {
      problems.push(`schema ${String(check.schema?.$id ?? "?")}: ${check.problems.join("; ")}`);
      continue;
    }
    bySaid.set(check.said, raw);
    parsed.set(check.said, check.schema);
  }
  for (const offering of definition.offerings) {
    const schema = parsed.get(offering.schema);
    if (!schema) problems.push(`offering ${offering.id}: no schema bytes with SAID ${offering.schema}`);
    else problems.push(...schemaFieldProblems(offering, schema));
  }
  const offerings = new Map(definition.offerings.map((offering) => [offering.id, offering]));
  for (const person of records.people())
    for (const [id, record] of Object.entries(person.records)) {
      const offering = offerings.get(id);
      if (!offering) {
        problems.push(`person ${person.id}: no offering ${id}`);
        continue;
      }
      for (const field of offering.fields)
        if (!record[field.key]?.trim()) problems.push(`person ${person.id}: ${id}.${field.key} is empty`);
    }
  return { problems, bySaid };
}

/**
 * Start an issuer: validate everything at boot, sign in to diddaemon, start the batch runner and
 * answer HTTP. It lives as long as the calling scope.
 */
export function* createIssuer(options: IssuerOptions): Operation<Issuer> {
  const definition = assertDefinition(options.definition);
  if (options.sessionSecret.length < 32) throw new Error("sessionSecret must be at least 32 characters");
  if (!options.staffPasscode) throw new Error("staffPasscode is required");
  const basePath = (options.basePath ?? "").replace(/\/+$/, "");
  if (basePath && !/^\/[A-Za-z0-9/_-]+$/.test(basePath)) throw new Error("basePath must be a path such as /issuer");
  const walletUrl = options.walletUrl ?? null;
  if (walletUrl !== null && !/^https?:\/\/[^\s"<>]+$/.test(walletUrl)) throw new Error("walletUrl must be an http(s) URL");
  const { problems, bySaid } = bootProblems(definition, options.schemas, options.records);
  if (problems.length) throw new DefinitionError(problems);

  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((line: string) => console.log(line));
  const { holderTenant } = options.diddaemon;
  const connection = "connection" in options.diddaemon
    ? options.diddaemon.connection
    : yield* connectDiddaemon(options.diddaemon);

  const runner = yield* useRunner({
    definition,
    connection,
    store: options.store,
    records: options.records,
    holderTenant,
    now,
    log,
    ...options.runner,
  });
  const scope = yield* useScope();
  const fetch = createHandler({
    definition,
    aid: connection.aid,
    schemas: bySaid,
    store: options.store,
    records: options.records,
    runner,
    scope,
    sessionSecret: options.sessionSecret,
    passcode: options.passcode,
    staffPasscode: options.staffPasscode,
    basePath,
    trustProxy: options.trustProxy ?? false,
    assets: options.assets,
    walletUrl,
    now,
    log,
  });
  return { definition, aid: connection.aid, runner, fetch };
}
