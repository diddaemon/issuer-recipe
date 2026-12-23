import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { action, ensure, run, type Operation } from "effection";
import type { BatchView, MeView } from "../src/core/index.ts";
import { connectDiddaemon } from "../src/server/connect.ts";
import { DiddaemonError } from "../src/server/diddaemon.ts";
import { useIssuer } from "./harness.ts";

const ANA_OOBI = "http://wallets.test/oobi/EAna/agent";

interface Op { operation_id: string; state: string; reason: string | null; step: string | null; expired_phase: string | null; credential: Record<string, unknown>; issued_at: string; revocation: string | null }

/**
 * diddaemon's issuer routes over HTTP, without signature checks: enough to drive the real
 * `@diddaemon/client/issuer` through the recipe.
 */
function* useHttpFake(): Operation<{ origin: string; ops: Map<string, Op>; signed: string[] }> {
  const ops = new Map<string, Op>();
  const signed: string[] = [];
  const read = (req: IncomingMessage) =>
    new Promise<Record<string, unknown>>((resolve) => {
      let text = "";
      req.on("data", (chunk) => (text += chunk));
      req.on("end", () => resolve(text ? JSON.parse(text) : {}));
    });
  const server = createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers["signature"] && req.headers["signature-input"]) signed.push(`${req.method} ${req.url}`);
    const url = req.url ?? "";
    if (req.method === "GET" && url === "/v1/account") return reply(200, { identity: { aid: "EOrgRootAid000000000000000000000000000000000", status: "ready" } });
    if (req.method === "POST" && url === "/v1/issuer/recipients/discover") {
      const body = await read(req);
      if (body.email !== "ana@example.test" || body.tenant !== "holders") return reply(404, { code: "no_holder", message: "No holder" });
      return reply(200, { aid: "EAna", oobi: ANA_OOBI });
    }
    if (req.method === "POST" && url === "/v1/issuer/credentials") {
      const body = await read(req);
      if ((body.recipient as { oobi?: string }).oobi !== ANA_OOBI) return reply(400, { code: "bad_request", message: "Name the recipient by OOBI" });
      const id = String(body.operation_id);
      const op = ops.get(id) ?? {
        operation_id: id, state: "pending", reason: null, step: null, expired_phase: null, revocation: null, issued_at: new Date().toISOString(),
        credential: { schema: body.schema, holder: "EHolder", attributes: body.attributes, said: null, registry: null },
      };
      ops.set(id, op);
      return reply(202, op);
    }
    if (req.method === "GET" && url === "/v1/issuer/credentials") return reply(200, { credentials: [...ops.values()] });
    const revoke = /^\/v1\/issuer\/credentials\/([^/]+)\/revoke$/.exec(url);
    if (req.method === "POST" && revoke) {
      const op = ops.get(decodeURIComponent(revoke[1]!));
      if (!op) return reply(404, { code: "not_found" });
      op.state = "revoked";
      return reply(202, { operation_id: "rev", state: "revoked", status_url: "/v1/credential-operations/rev" });
    }
    reply(404, { code: "not_found", message: url });
  });
  const port = yield* action<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    return () => {};
  });
  yield* ensure(() => {
    server.closeAllConnections();
    server.close();
  });
  return { origin: `http://127.0.0.1:${port}`, ops, signed };
}

const login = (origin: string) => ({ origin, tenant: "issuers", email: "org@example.test", password: "a-long-enough-password" });

test("the real diddaemon client issues, lists and revokes through the recipe", () =>
  run(function* () {
    const fake = yield* useHttpFake();
    const connection = yield* connectDiddaemon(login(fake.origin));
    assert.equal(connection.aid, "EOrgRootAid000000000000000000000000000000000");
    const ctx = yield* useIssuer({ connection });
    const ana = yield* ctx.resident();
    const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "everything", idempotencyKey: "real-0001" });
    yield* ctx.issuer.runner.idle();
    assert.equal(fake.ops.size, 3);
    for (const op of fake.ops.values()) {
      op.state = "issued";
      op.step = "shared";
      op.credential.said = `ESaid${op.operation_id.replaceAll("-", "").slice(0, 39)}`;
    }
    yield* ctx.issuer.runner.poll();
    const me = yield* ana.call<MeView>("GET", "/api/me");
    assert.deepEqual(Object.values(me.body.latest).map((item) => item.state), ["issued", "issued", "issued"]);
    assert.ok(fake.signed.includes("GET /v1/issuer/credentials"), "calls are signed");

    const desk = yield* ctx.staff();
    const id = made.body.issuances[0]!.id;
    const revoked = yield* desk.call<{ state: string }>("POST", `/api/staff/issuances/${id}/revoke`, {});
    assert.equal(revoked.status, 200);
    yield* ctx.issuer.runner.poll();
    assert.equal(ctx.db.issuance(id)!.state, "revoked");

    const ben = yield* ctx.resident("ben@example.test", "10.0.0.7");
    yield* ben.call("POST", "/api/batches", { request: "permit", idempotencyKey: "real-0002" });
    yield* ctx.issuer.runner.idle();
    assert.equal((yield* ben.call<MeView>("GET", "/api/me")).body.latest.permit!.failure, "no_wallet");
  }));

test("the phase an offer expired in reaches the resident through the real client", () =>
  run(function* () {
    const fake = yield* useHttpFake();
    const ctx = yield* useIssuer({ connection: yield* connectDiddaemon(login(fake.origin)) });
    const ana = yield* ctx.resident();
    yield* ana.call("POST", "/api/batches", { request: "permit", idempotencyKey: "real-0004" });
    yield* ctx.issuer.runner.idle();
    for (const op of fake.ops.values()) Object.assign(op, { state: "failed", step: "expired", expired_phase: "registry_update", reason: "Issuance expired" });
    yield* ctx.issuer.runner.poll();
    const { permit } = (yield* ana.call<MeView>("GET", "/api/me")).body.latest;
    assert.deepEqual([permit!.state, permit!.reason], ["expired", "The wallet accepted the offer, but it expired before the issuer finished issuing."]);
  }));

test("an unreachable diddaemon is a typed error at sign-in", () =>
  run(function* () {
    try {
      yield* connectDiddaemon(login("http://127.0.0.1:9"));
      assert.fail("expected an error");
    } catch (error) {
      assert.ok(error instanceof DiddaemonError);
      assert.equal(error.status, 0);
    }
  }));

test("the issuer stops cleanly right after its queue drains", () =>
  run(function* () {
    const fake = yield* useHttpFake();
    const connection = yield* connectDiddaemon(login(fake.origin));
    const ctx = yield* useIssuer({ connection });
    const ana = yield* ctx.resident();
    yield* ana.call("POST", "/api/batches", { request: "everything", idempotencyKey: "real-0003" });
    yield* ctx.issuer.runner.idle();
    assert.equal(fake.ops.size, 3);
  }));
