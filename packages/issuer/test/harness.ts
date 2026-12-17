import { run, until, type Operation } from "effection";
import { createIssuer, type Issuer, type IssuerOptions } from "../src/server/issuer.ts";
import type { SqliteStore } from "../src/server/store.ts";
import type { IssuerConnection } from "../src/server/diddaemon.ts";
import { definition, FakeDiddaemon, SCHEMAS, store as openStore } from "./fixtures.ts";

export const PASSCODE = "open-sesame-portal";
export const STAFF = "staff-passcode-value";
export const SECRET = "x".repeat(40);
export const ORIGIN = "http://issuer.test";

export interface Client {
  cookies: Map<string, string>;
  send(method: string, path: string, options?: { json?: unknown; form?: Record<string, string>; headers?: Record<string, string> }): Operation<Response>;
  /** Send and read the JSON body. */
  call<T = Record<string, unknown>>(method: string, path: string, json?: unknown): Operation<{ status: number; body: T }>;
}

export interface Ctx {
  issuer: Issuer;
  fake: FakeDiddaemon;
  db: SqliteStore;
  client(address?: string): Client;
  /** Sign a fresh client through the gate and in as a person. */
  resident(email?: string, address?: string): Operation<Client>;
  staff(): Operation<Client>;
}

export type Setup = Partial<Omit<IssuerOptions, "diddaemon">> & { fake?: FakeDiddaemon; db?: SqliteStore; connection?: IssuerConnection };

export function* useIssuer(setup: Setup = {}): Operation<Ctx> {
  const { fake: given, db: database, connection: real, ...options } = setup;
  const fake = given ?? new FakeDiddaemon();
  const db = database ?? openStore();
  const issuer = yield* createIssuer({
    definition: definition(),
    schemas: Object.values(SCHEMAS),
    diddaemon: { connection: real ?? fake, holderTenant: "holders" },
    records: db,
    store: db,
    sessionSecret: SECRET,
    passcode: PASSCODE,
    staffPasscode: STAFF,
    log: () => {},
    ...options,
    runner: { pollEvery: 60_000, ...options.runner },
  });

  const client = (address = "10.0.0.1"): Client => {
    const cookies = new Map<string, string>();
    const self: Client = {
      cookies,
      *send(method, path, options = {}) {
        const headers = new Headers(options.headers);
        if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
        let body: string | undefined;
        if (options.json !== undefined) {
          headers.set("content-type", "application/json");
          body = JSON.stringify(options.json);
        } else if (options.form) {
          headers.set("content-type", "application/x-www-form-urlencoded");
          body = new URLSearchParams(options.form).toString();
        }
        headers.set("host", "issuer.test");
        const response = yield* until(issuer.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), { clientAddress: address }));
        for (const line of response.headers.getSetCookie()) {
          const [pair] = line.split(";");
          const index = pair!.indexOf("=");
          const name = pair!.slice(0, index);
          const value = pair!.slice(index + 1);
          if (value) cookies.set(name, value);
          else cookies.delete(name);
        }
        return response;
      },
      *call(method, path, json) {
        const response = yield* self.send(method, path, json === undefined ? {} : { json });
        const text = yield* until(response.text());
        return { status: response.status, body: (text ? JSON.parse(text) : null) as never };
      },
    };
    return self;
  };

  return {
    issuer,
    fake,
    db,
    client,
    *resident(email = "ana@example.test", address) {
      const c = client(address);
      const gate = yield* c.call("POST", "/api/gate", { passcode: PASSCODE });
      if (gate.status !== 200) throw new Error(`gate ${gate.status}`);
      const signIn = yield* c.call("POST", "/api/session", { email });
      if (signIn.status !== 200) throw new Error(`sign-in ${signIn.status}`);
      return c;
    },
    *staff() {
      const c = client("10.0.0.99");
      const signIn = yield* c.call("POST", "/api/staff/session", { passcode: STAFF });
      if (signIn.status !== 200) throw new Error(`staff ${signIn.status}`);
      return c;
    },
  };
}

/** Run a test body with an issuer that lives until the body ends. */
export function withIssuer(body: (ctx: Ctx) => Operation<void>, setup: Setup = {}): Promise<void> {
  return run(function* () {
    const ctx = yield* useIssuer(setup);
    yield* body(ctx);
  });
}
