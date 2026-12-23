import { randomBytes, randomUUID } from "node:crypto";
import type { Operation, Scope } from "effection";
import {
  ACTIVE_STATES,
  RETRYABLE_STATES,
  countStates,
  offeringsFor,
  type ApiError,
  type ApiErrorCode,
  type BatchView,
  type IssuanceView,
  type IssuerDefinition,
  type MeView,
  type PersonView,
  type PublicIssuer,
  type SessionView,
  type StaffView,
} from "../core/index.ts";
import { GATE_SCRIPT_SOURCE, gatePage } from "./html.ts";
import { BusyError, RevokeError, type Runner } from "./runner.ts";
import { createLimiter, maskEmail, parseCookies, passcodeMatches, seal, unseal } from "./session.ts";
import type { BatchRow, IssuanceRow, IssuanceStore, Person, RecordSource } from "./store.ts";

const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_BODY = 16_384;
const ATTEMPTS = 6;
const ATTEMPT_WINDOW_MS = 60_000;

export interface RequestInfo {
  /** The client's address, from the socket. Limits login attempts per client. */
  clientAddress?: string;
}

export interface HandlerOptions {
  definition: IssuerDefinition;
  aid: string;
  schemas: Map<string, Uint8Array>;
  store: IssuanceStore;
  records: RecordSource;
  runner: Runner;
  scope: Scope;
  sessionSecret: string;
  /** The residents' passcode. Without one there is no gate. */
  passcode: string | null;
  staffPasscode: string;
  /** Where the issuer is mounted, such as `/issuer`; empty at the root. */
  basePath: string;
  /** Trust `X-Forwarded-For` and `X-Forwarded-Proto` from a reverse proxy. */
  trustProxy: boolean;
  /** Serves the app's pages and files once the gate is open. */
  assets?: (request: Request) => Promise<Response>;
  walletUrl: string | null;
  now: () => Date;
  log: (line: string) => void;
}

class HttpError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const COMMON_HEADERS: Record<string, string> = {
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
};

function withHeaders(response: Response, extra: Record<string, string> = {}): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries({ ...COMMON_HEADERS, ...extra })) if (!headers.has(name)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const json = (status: number, body: unknown, cookies: string[] = []) => {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
};
const problem = (status: number, code: ApiErrorCode, message: string) =>
  json(status, { code, message } satisfies ApiError);

const newId = (prefix: string) => `${prefix}_${randomBytes(16).toString("base64url")}`;

/** The issuer's HTTP handler: its API, schema OOBIs, health, and the gate in front of the app. */
export function createHandler(options: HandlerOptions) {
  const { definition, store, records, runner, scope, basePath } = options;
  const nowMs = () => options.now().getTime();
  const iso = () => options.now().toISOString();
  const limiter = createLimiter(ATTEMPTS, ATTEMPT_WINDOW_MS, nowMs);
  const residentCookie = `${definition.id}_session`;
  const staffCookie = `${definition.id}_staff`;
  const apiPath = `${basePath}/api`;
  const offeringIds = new Set(definition.offerings.map((offering) => offering.id));

  const publicIssuer: PublicIssuer = {
    id: definition.id,
    name: definition.brand.name,
    aid: options.aid,
    offerings: definition.offerings.map(({ id, schema }) => ({ id, schema })),
    definition,
    walletUrl: options.walletUrl,
  };

  const secure = (request: Request) =>
    new URL(request.url).protocol === "https:" ||
    (options.trustProxy && request.headers.get("x-forwarded-proto") === "https");
  const cookie = (request: Request, name: string, path: string, value: string, maxAgeS: number) =>
    `${name}=${value}; Path=${path}; Max-Age=${maxAgeS}; HttpOnly; SameSite=Strict${secure(request) ? "; Secure" : ""}`;
  const sealed = (payload: Record<string, unknown>) => seal(options.sessionSecret, payload, SESSION_MS, nowMs());
  const read = (request: Request, name: string) =>
    unseal(options.sessionSecret, parseCookies(request.headers.get("cookie"))[name], nowMs());
  const residentCookieOf = (request: Request, payload: Record<string, unknown> | null) =>
    payload
      ? cookie(request, residentCookie, basePath || "/", sealed(payload), SESSION_MS / 1000)
      : cookie(request, residentCookie, basePath || "/", "", 0);

  const resident = (request: Request) => {
    const session = read(request, residentCookie);
    const gate = options.passcode === null || session?.gate === true;
    const person = gate && typeof session?.person === "string" ? records.person(session.person) : null;
    return { gate, person };
  };
  const isStaff = (request: Request) => read(request, staffCookie)?.staff === true;
  const clientKey = (request: Request, info: RequestInfo) => {
    if (options.trustProxy) {
      const forwarded = request.headers.get("x-forwarded-for")?.split(",").pop()?.trim();
      if (forwarded) return forwarded;
    }
    return info.clientAddress ?? "unknown";
  };

  const personView = (person: Person): PersonView => ({
    id: person.id,
    displayName: person.displayName,
    maskedEmail: maskEmail(person.email),
  });
  const issuanceView = (row: IssuanceRow): IssuanceView => ({
    id: row.id,
    batch: row.batchId,
    offering: row.offering,
    state: row.state,
    step: runner.stepOf(row),
    failure: row.failure,
    reason: row.reason,
    said: row.said,
    updatedAt: row.updatedAt,
  });
  const batchView = (batch: BatchRow): BatchView => {
    const issuances = store.issuancesOfBatch(batch.id).map(issuanceView);
    return {
      id: batch.id,
      request: batch.request,
      createdAt: batch.createdAt,
      issuances,
      counts: countStates(issuances.map((item) => item.state)),
    };
  };
  const latestOf = (personId: string) => {
    const latest: Record<string, IssuanceRow> = {};
    for (const row of store.issuancesOfPerson(personId)) latest[row.offering] = row;
    return latest;
  };
  const sessionView = (gate: boolean, person: Person | null): SessionView => ({
    gate,
    person: person ? personView(person) : null,
  });

  async function body(request: Request): Promise<Record<string, unknown>> {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_BODY) throw new HttpError(413, "bad_request", "That request is too large.");
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader)
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY) {
          await reader.cancel();
          throw new HttpError(413, "bad_request", "That request is too large.");
        }
        chunks.push(value);
      }
    const text = Buffer.concat(chunks).toString("utf8");
    const type = request.headers.get("content-type") ?? "";
    if (type.startsWith("application/x-www-form-urlencoded"))
      return Object.fromEntries(new URLSearchParams(text));
    if (!text) return {};
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // fall through
    }
    throw new HttpError(400, "bad_request", "The request body is not a JSON object.");
  }

  /**
   * Cross-site requests may not change anything. Cookies are SameSite=Strict, a foreign Origin
   * or Sec-Fetch-Site is refused, and mutations other than the gate form must be JSON, which a
   * cross-site form cannot send.
   */
  function guardMutation(request: Request, allowForm: boolean) {
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    const host = request.headers.get("x-forwarded-host") && options.trustProxy
      ? request.headers.get("x-forwarded-host")
      : request.headers.get("host") ?? new URL(request.url).host;
    if (site && site !== "same-origin" && site !== "none")
      throw new HttpError(403, "cross_site", "Cross-site requests are refused.");
    if (origin && origin !== "null") {
      let originHost: string | null = null;
      try {
        originHost = new URL(origin).host;
      } catch {
        // refused below
      }
      if (originHost !== host) throw new HttpError(403, "cross_site", "Cross-site requests are refused.");
    } else if (origin === "null") throw new HttpError(403, "cross_site", "Cross-site requests are refused.");
    if (request.method === "DELETE") return;
    const type = request.headers.get("content-type") ?? "";
    const isJson = type.startsWith("application/json");
    const isForm = type.startsWith("application/x-www-form-urlencoded");
    if (!isJson && !(allowForm && isForm)) throw new HttpError(415, "bad_request", "Send JSON.");
  }

  const safeNext = (value: unknown) => {
    const next = typeof value === "string" ? value : "";
    return next.startsWith(`${basePath}/`) && !next.startsWith("//") && !next.includes("\\") ? next : `${basePath}/`;
  };

  const gateHtml = (status: number, next: string, error?: string) =>
    new Response(gatePage(definition, { action: `${apiPath}/gate`, next, error }), {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          `default-src 'none'; style-src 'unsafe-inline'; script-src ${GATE_SCRIPT_SOURCE}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      },
    });

  const run = <T>(operation: () => Operation<T>) => scope.run(operation);

  // ---------------- resident ----------------

  async function gate(request: Request, info: RequestInfo): Promise<Response> {
    guardMutation(request, true);
    const input = await body(request);
    const isForm = (request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");
    const next = safeNext(input.next);
    const key = `gate|${clientKey(request, info)}`;
    if (options.passcode === null) return isForm ? redirect(next) : json(200, sessionView(true, null));
    if (limiter.blocked(key)) {
      const message = "Too many attempts. Wait a minute and try again.";
      return isForm ? gateHtml(429, next, message) : problem(429, "too_many_attempts", message);
    }
    if (!passcodeMatches(options.passcode, typeof input.passcode === "string" ? input.passcode : "")) {
      limiter.fail(key);
      const message = "That passcode is not right.";
      return isForm ? gateHtml(401, next, message) : problem(401, "bad_passcode", message);
    }
    const set = residentCookieOf(request, { gate: true });
    return isForm ? redirect(next, [set]) : json(200, sessionView(true, null), [set]);
  }

  function redirect(to: string, cookies: string[] = []) {
    const headers = new Headers({ location: to, "cache-control": "no-store" });
    for (const value of cookies) headers.append("set-cookie", value);
    return new Response(null, { status: 303, headers });
  }

  async function signIn(request: Request, info: RequestInfo): Promise<Response> {
    guardMutation(request, false);
    const { gate } = resident(request);
    if (!gate) throw new HttpError(401, "gate_closed", "Enter the passcode first.");
    const input = await body(request);
    const key = `signin|${clientKey(request, info)}`;
    if (limiter.blocked(key)) throw new HttpError(429, "too_many_attempts", "Too many attempts. Wait a minute and try again.");
    const email = typeof input.email === "string" ? input.email.trim() : "";
    const person = email && email.length <= 254 ? records.personByEmail(email) : null;
    if (!person) {
      limiter.fail(key);
      throw new HttpError(404, "no_record", "We could not find a record for that email. Check it and try again.");
    }
    return json(200, sessionView(true, person), [residentCookieOf(request, { gate: true, person: person.id })]);
  }

  function signedIn(request: Request): Person {
    const { gate, person } = resident(request);
    if (!gate) throw new HttpError(401, "gate_closed", "Enter the passcode first.");
    if (!person) throw new HttpError(401, "signed_out", "Sign in first.");
    return person;
  }

  function me(request: Request): Response {
    const person = signedIn(request);
    const records_: MeView["records"] = {};
    for (const [offering, record] of Object.entries(person.records)) if (offeringIds.has(offering)) records_[offering] = record;
    const latest = Object.fromEntries(Object.entries(latestOf(person.id)).map(([id, row]) => [id, issuanceView(row)]));
    return json(200, { person: personView(person), records: records_, latest } satisfies MeView);
  }

  /** Start a batch for the person: every requested offering they hold a record for and do not already have. */
  function startBatch(person: Person, request: string, idempotencyKey: string, blockRevoked: boolean): { status: number; batch: BatchRow } {
    const existing = store.batchByKey(person.id, idempotencyKey);
    if (existing) return { status: 200, batch: existing };
    const wanted = offeringsFor(definition, request);
    if (!wanted) throw new HttpError(404, "not_found", "That credential does not exist.");
    const latest = latestOf(person.id);
    const due = wanted.filter((id) => {
      const state = latest[id]?.state;
      return person.records[id] && !(state && (ACTIVE_STATES.has(state) || (blockRevoked && state === "revoked")));
    });
    if (!due.length) throw new HttpError(409, "nothing_to_issue", "There is nothing left to issue here.");
    if (!runner.hasRoom(due.length)) throw new HttpError(503, "busy", new BusyError().message);
    const at = iso();
    const batch: BatchRow = { id: newId("bat"), personId: person.id, request, idempotencyKey, createdAt: at };
    const schemas = new Map(definition.offerings.map((offering) => [offering.id, offering.schema]));
    const rows: IssuanceRow[] = due.map((offering) => ({
      id: randomUUID(),
      batchId: batch.id,
      personId: person.id,
      offering,
      schema: schemas.get(offering)!,
      state: "pending",
      failure: null,
      reason: null,
      said: null,
      submitted: false,
      createdAt: at,
      updatedAt: at,
    }));
    store.createBatch(batch, rows);
    runner.enqueue(rows.map((row) => row.id));
    return { status: 201, batch };
  }

  async function createBatch(request: Request): Promise<Response> {
    guardMutation(request, false);
    const person = signedIn(request);
    const input = await body(request);
    const id = typeof input.request === "string" ? input.request : "";
    const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey : "";
    if (!id || !/^[A-Za-z0-9_-]{8,128}$/.test(key))
      throw new HttpError(400, "bad_request", "Name what to issue and give an idempotency key of 8 to 128 URL-safe characters.");
    const { status, batch } = startBatch(person, id, `resident:${key}`, true);
    return json(status, batchView(batch));
  }

  function ownBatch(request: Request, id: string): BatchRow {
    const person = signedIn(request);
    const batch = store.batch(id);
    if (!batch || batch.personId !== person.id) throw new HttpError(404, "not_found", "That batch does not exist.");
    return batch;
  }

  function retry(request: Request, id: string): Response {
    guardMutation(request, false);
    const batch = ownBatch(request, id);
    const failed = store.issuancesOfBatch(batch.id).filter((row) => RETRYABLE_STATES.has(row.state));
    if (!failed.length) throw new HttpError(409, "nothing_to_issue", "Nothing in this batch needs another try.");
    if (!runner.hasRoom(failed.length)) throw new HttpError(503, "busy", new BusyError().message);
    const at = iso();
    const fresh = failed.map((row) => {
      const next: IssuanceRow = {
        ...row,
        id: randomUUID(),
        state: "pending",
        failure: null,
        reason: null,
        said: null,
        submitted: false,
        createdAt: at,
        updatedAt: at,
      };
      store.replaceIssuance(row.id, next);
      return next.id;
    });
    runner.enqueue(fresh);
    return json(200, batchView(batch));
  }

  // ---------------- staff ----------------

  async function staffSignIn(request: Request, info: RequestInfo): Promise<Response> {
    guardMutation(request, false);
    const input = await body(request);
    const key = `staff|${clientKey(request, info)}`;
    if (limiter.blocked(key)) throw new HttpError(429, "too_many_attempts", "Too many attempts. Wait a minute and try again.");
    if (!passcodeMatches(options.staffPasscode, typeof input.passcode === "string" ? input.passcode : "")) {
      limiter.fail(key);
      throw new HttpError(401, "bad_passcode", "That passcode is not right.");
    }
    return json(200, { staff: true }, [cookie(request, staffCookie, `${apiPath}/staff`, sealed({ staff: true }), SESSION_MS / 1000)]);
  }

  function staffOnly(request: Request) {
    if (!isStaff(request)) throw new HttpError(401, "staff_only", "Staff sign-in is required.");
  }

  function staffView(): StaffView {
    const people = new Map(records.people().map((person) => [person.id, person]));
    return {
      issuances: store
        .issuances()
        .reverse()
        .map((row) => {
          const person = people.get(row.personId);
          return {
            ...issuanceView(row),
            person: { id: row.personId, displayName: person?.displayName ?? row.personId, email: person?.email ?? "" },
          };
        }),
      people: [...people.values()].map((person) => ({
        id: person.id,
        displayName: person.displayName,
        email: person.email,
        offerings: Object.keys(person.records).filter((id) => offeringIds.has(id)),
      })),
    };
  }

  async function revoke(request: Request, id: string): Promise<Response> {
    guardMutation(request, false);
    staffOnly(request);
    try {
      await run(() => runner.revoke(id));
    } catch (error) {
      if (error instanceof RevokeError)
        throw new HttpError(error.code === "not_found" ? 404 : error.code === "conflict" ? 409 : 503, error.code, error.message);
      throw error;
    }
    return json(200, issuanceView(store.issuance(id)!));
  }

  function reissue(request: Request, id: string): Response {
    guardMutation(request, false);
    staffOnly(request);
    const row = store.issuance(id);
    const person = row ? records.person(row.personId) : null;
    if (!row || !person) throw new HttpError(404, "not_found", "That credential does not exist.");
    const done = store.batchByKey(person.id, `staff:${row.id}`);
    if (done) return json(200, batchView(done));
    if (latestOf(person.id)[row.offering]?.id !== row.id)
      throw new HttpError(409, "conflict", "A newer issuance of this credential exists.");
    if (ACTIVE_STATES.has(row.state)) throw new HttpError(409, "conflict", "This credential is still active.");
    const { status, batch } = startBatch(person, row.offering, `staff:${row.id}`, false);
    return json(status, batchView(batch));
  }

  function staffIssue(request: Request, input: Record<string, unknown>): Response {
    const person = typeof input.person === "string" ? records.person(input.person) : null;
    const offering = typeof input.offering === "string" ? input.offering : "";
    if (!person || !offeringIds.has(offering)) throw new HttpError(404, "not_found", "That person or credential does not exist.");
    const key = typeof input.idempotencyKey === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(input.idempotencyKey)
      ? input.idempotencyKey
      : null;
    if (!key) throw new HttpError(400, "bad_request", "Give an idempotency key of 8 to 128 URL-safe characters.");
    const { status, batch } = startBatch(person, offering, `staff:${key}`, false);
    void request;
    return json(status, batchView(batch));
  }

  // ---------------- routing ----------------

  async function route(request: Request, info: RequestInfo): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method;
    const path = url.pathname;
    if (basePath && path !== basePath && !path.startsWith(`${basePath}/`)) return problem(404, "not_found", "Not found.");
    const local = path.slice(basePath.length) || "/";

    if (local === "/healthz" && (method === "GET" || method === "HEAD"))
      return new Response("ok", { headers: { "content-type": "text/plain", "cache-control": "no-store" } });
    if (local === "/robots.txt" && method === "GET")
      return new Response("User-agent: *\nDisallow: /\n", { headers: { "content-type": "text/plain" } });
    if (local.startsWith("/oobi/") && method === "GET") {
      const raw = options.schemas.get(local.slice("/oobi/".length));
      if (!raw) return problem(404, "not_found", "No such schema.");
      return new Response(new Uint8Array(raw), {
        headers: { "content-type": "application/schema+json", "cache-control": "public, max-age=3600" },
      });
    }

    if (local === "/api" || local.startsWith("/api/")) {
      const api = local.slice(4);
      const parts = api.split("/").filter(Boolean);
      if (api === "/issuer" && method === "GET") return json(200, publicIssuer);
      if (api === "/gate" && method === "POST") return gate(request, info);
      if (api === "/session") {
        if (method === "GET") {
          const { gate: open, person } = resident(request);
          return json(200, sessionView(open, person));
        }
        if (method === "POST") return signIn(request, info);
        if (method === "DELETE") {
          guardMutation(request, false);
          const { gate: open } = resident(request);
          return json(200, sessionView(open, null), [residentCookieOf(request, open ? { gate: true } : null)]);
        }
      }
      if (api === "/me" && method === "GET") return me(request);
      if (api === "/batches" && method === "POST") return createBatch(request);
      if (parts[0] === "batches" && parts[1] && parts.length === 2 && method === "GET")
        return json(200, batchView(ownBatch(request, parts[1])));
      if (parts[0] === "batches" && parts[1] && parts[2] === "retry" && parts.length === 3 && method === "POST")
        return retry(request, parts[1]);
      if (parts[0] === "staff") {
        if (api === "/staff/session" && method === "POST") return staffSignIn(request, info);
        if (api === "/staff/session" && method === "DELETE") {
          guardMutation(request, false);
          return json(200, { staff: false }, [cookie(request, staffCookie, `${apiPath}/staff`, "", 0)]);
        }
        if (api === "/staff/session" && method === "GET") return json(200, { staff: isStaff(request) });
        if (api === "/staff/issuances" && method === "GET") {
          staffOnly(request);
          return json(200, staffView());
        }
        if (api === "/staff/issuances" && method === "POST") {
          guardMutation(request, false);
          staffOnly(request);
          return staffIssue(request, await body(request));
        }
        if (parts[1] === "issuances" && parts[2] && parts.length === 4 && method === "POST") {
          if (parts[3] === "revoke") return revoke(request, parts[2]);
          if (parts[3] === "reissue") return reissue(request, parts[2]);
        }
      }
      return problem(404, "not_found", "Not found.");
    }

    // The app itself: nothing of it is served before the passcode.
    if (method !== "GET" && method !== "HEAD") return problem(405, "bad_request", "Method not allowed.");
    if (!resident(request).gate) {
      const accepts = request.headers.get("accept") ?? "";
      if (accepts.includes("text/html") || !/\.[a-z0-9]+$/i.test(local)) return gateHtml(401, safeNext(path + url.search));
      return problem(401, "gate_closed", "Enter the passcode first.");
    }
    if (!options.assets) return problem(404, "not_found", "Not found.");
    return options.assets(request);
  }

  return async function fetch(request: Request, info: RequestInfo = {}): Promise<Response> {
    const started = Date.now();
    let response: Response;
    try {
      response = await route(request, info);
    } catch (error) {
      if (error instanceof HttpError) response = problem(error.status, error.code, error.message);
      else if (error instanceof BusyError) response = problem(503, "busy", error.message);
      else {
        options.log(`error ${request.method} ${new URL(request.url).pathname}: ${error instanceof Error ? error.name : "unknown"}`);
        response = problem(500, "unavailable", "Something went wrong on our side.");
      }
    }
    options.log(`${request.method} ${new URL(request.url).pathname} ${response.status} ${Date.now() - started}ms`);
    return withHeaders(response);
  };
}
