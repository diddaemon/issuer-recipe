import { test } from "node:test";
import assert from "node:assert/strict";
import { run, spawn } from "effection";
import type { BatchView, MeView } from "../src/core/index.ts";
import type { ExpiredWait, IssuerCredential } from "@diddaemon/client/issuer";
import { DiddaemonError, remoteCredential } from "../src/server/diddaemon.ts";
import { definition, FakeDiddaemon, store, walletOobi } from "./fixtures.ts";
import { useIssuer, withIssuer } from "./harness.ts";

const schemaOf = (offering: string) => definition().offerings.find((item) => item.id === offering)!.schema;
const stateOf = (batch: BatchView) => Object.fromEntries(batch.issuances.map((item) => [item.offering, item.state]));

test("a set issues three credentials, each its own operation, read by one poll", () =>
  withIssuer(function* ({ issuer, fake, resident }) {
    const ana = yield* resident();
    const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0001" });
    assert.equal(made.status, 201);
    assert.equal(made.body.issuances.length, 3);
    yield* issuer.runner.idle();
    assert.equal(fake.issueCalls.length, 3);
    assert.deepEqual(new Set(fake.issueCalls), new Set(made.body.issuances.map((item) => item.id)));
    const op = fake.ops.get(made.body.issuances[1]!.id)!;
    assert.deepEqual(op.recipient, { oobi: walletOobi("ana@example.test") });
    assert.deepEqual(fake.discoverCalls[0], { tenant: "holders", email: "ana@example.test" });
    assert.deepEqual(op.attributes, { holderName: "Ana Example", address: { street: "1 Main St", city: "Springfield" } });

    fake.acceptAll();
    const before = fake.listCalls;
    yield* issuer.runner.poll();
    assert.equal(fake.listCalls, before + 1, "one list read covers every open issuance");
    const read = yield* ana.call<BatchView>("GET", `/api/batches/${made.body.id}`);
    assert.deepEqual(read.body.counts, { total: 3, issued: 3, pending: 0, failed: 0, revoked: 0 });
  }));

test("the same idempotency key returns the same batch and issues nothing more", () =>
  withIssuer(function* ({ issuer, fake, resident }) {
    const ana = yield* resident();
    const first = yield* ana.call<BatchView>("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0002" });
    const again = yield* ana.call<BatchView>("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0002" });
    assert.equal(again.status, 200);
    assert.equal(again.body.id, first.body.id);
    yield* issuer.runner.idle();
    assert.equal(fake.issueCalls.length, 3);
    const other = yield* ana.call("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0003" });
    assert.equal(other.status, 409, "everything is already pending");
  }));

test("partial failure shows 2 of 3 issued, and retry starts only the failed one", () =>
  withIssuer(function* ({ issuer, fake, resident }) {
    fake.failures.set(schemaOf("license"), [new DiddaemonError(503, "unavailable")]);
    const ana = yield* resident();
    const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0004" });
    yield* issuer.runner.idle();
    fake.acceptAll();
    yield* issuer.runner.poll();
    const partial = yield* ana.call<BatchView>("GET", `/api/batches/${made.body.id}`);
    assert.deepEqual(stateOf(partial.body), { permit: "issued", residence: "issued", license: "failed" });
    assert.equal(partial.body.counts.issued, 2);
    assert.equal(partial.body.issuances.find((item) => item.offering === "license")!.failure, "unavailable");

    const calls = fake.issueCalls.length;
    const retried = yield* ana.call<BatchView>("POST", `/api/batches/${made.body.id}/retry`, {});
    assert.equal(retried.status, 200);
    yield* issuer.runner.idle();
    assert.equal(fake.issueCalls.length, calls + 1, "only the failed one is sent again");
    const license = retried.body.issuances.find((item) => item.offering === "license")!;
    assert.notEqual(license.id, partial.body.issuances.find((item) => item.offering === "license")!.id);
    fake.acceptAll();
    yield* issuer.runner.poll();
    const done = yield* ana.call<BatchView>("GET", `/api/batches/${made.body.id}`);
    assert.equal(done.body.counts.issued, 3);
    const nothing = yield* ana.call("POST", `/api/batches/${made.body.id}/retry`, {});
    assert.equal(nothing.status, 409);
  }));

test("no wallet for the email fails with its own code; an expired offer reads expired", () =>
  withIssuer(function* ({ issuer, fake, resident }) {
    const ana = yield* resident();
    const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0005" });
    yield* issuer.runner.idle();
    fake.unknown.add("ben@example.test");
    const ben = yield* resident("ben@example.test", "10.0.0.7");
    yield* ben.call("POST", "/api/batches", { request: "permit", idempotencyKey: "click-0006" });
    yield* issuer.runner.idle();
    assert.equal((yield* ben.call<MeView>("GET", "/api/me")).body.latest.permit!.failure, "no_wallet");
    assert.equal(fake.issueCalls.length, 3, "nothing is issued without an OOBI");
    fake.expire(made.body.issuances.find((item) => item.offering === "license")!.id, "holder_key_exchange");
    yield* issuer.runner.poll();
    const me = yield* ana.call<MeView>("GET", "/api/me");
    assert.equal(me.body.latest.license!.state, "expired");
    assert.equal(me.body.latest.residence!.state, "pending");
  }));

test("an expired offer says whose side was late", () =>
  withIssuer(function* ({ issuer, fake, resident }) {
    const ana = yield* resident();
    const reasonAfter = function* (phase: ExpiredWait, key: string) {
      const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "permit", idempotencyKey: key });
      yield* issuer.runner.idle();
      fake.expire(made.body.issuances[0]!.id, phase);
      yield* issuer.runner.poll();
      const { permit } = (yield* ana.call<MeView>("GET", "/api/me")).body.latest;
      assert.deepEqual([permit!.state, permit!.failure], ["expired", "expired"]);
      return permit!.reason;
    };
    assert.equal(yield* reasonAfter("holder_consent", "expire-0001"), "The offer expired before the wallet answered it.");
    assert.equal(yield* reasonAfter("holder_key_exchange", "expire-0002"), "The offer expired before the wallet accepted it.");
    assert.equal(yield* reasonAfter("group_approval", "expire-0003"), "The offer expired before the issuer's approvers signed it.");
    assert.equal(yield* reasonAfter("registry_update", "expire-0004"), "The wallet accepted the offer, but it expired before the issuer finished issuing.");
  }));

test("a failure that is not an expiry keeps diddaemon's reason, whatever words it uses", () =>
  withIssuer(function* ({ issuer, fake, resident }) {
    const ana = yield* resident();
    const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "permit", idempotencyKey: "expire-0005" });
    yield* issuer.runner.idle();
    fake.fail(made.body.issuances[0]!.id, "The holder's certificate expired");
    yield* issuer.runner.poll();
    const { permit } = (yield* ana.call<MeView>("GET", "/api/me")).body.latest;
    assert.deepEqual([permit!.state, permit!.failure, permit!.reason], ["failed", "failed", "The holder's certificate expired"]);
  }));

test("a restart resubmits accepted work under the same operation ids and keeps polling the rest", async () => {
  const dir = await import("node:fs/promises").then((fs) => fs.mkdtemp(`${process.env.TMPDIR ?? "/tmp"}/issuer-`));
  const path = `${dir}/issuer.sqlite`;
  const fake = new FakeDiddaemon();
  let batchId = "";
  let held = "";
  // First life: one issuance reaches diddaemon, the next is held mid-call when the process stops.
  await run(function* () {
    const ctx = yield* useIssuer({ fake, db: store(path), runner: { workers: 1 } });
    const ana = yield* ctx.resident();
    fake.hold = true;
    const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0006" });
    batchId = made.body.id;
    yield* fake.arrived();
    fake.release();
    held = yield* fake.arrived();
  });
  fake.hold = false;
  assert.equal(fake.ops.size, 1, "one issuance reached diddaemon before the stop");
  const sentBefore = fake.issueCalls.length;

  await run(function* () {
    const ctx = yield* useIssuer({ fake, db: store(path), runner: { workers: 1 } });
    yield* ctx.issuer.runner.idle();
    const resent = fake.issueCalls.slice(sentBefore);
    assert.ok(resent.includes(held), "the interrupted issuance is sent again with its own id");
    assert.equal(resent.length, 2, "only the two never accepted are sent");
    assert.equal(fake.ops.size, 3);
    fake.acceptAll();
    yield* ctx.issuer.runner.poll();
    const batch = ctx.db.issuancesOfBatch(batchId);
    assert.deepEqual(batch.map((row) => row.state), ["issued", "issued", "issued"]);
  });
});

test("a full queue answers 503 busy without starting a batch", () =>
  withIssuer(
    function* ({ fake, resident, db }) {
      fake.hold = true;
      const ana = yield* resident();
      const first = yield* ana.call("POST", "/api/batches", { request: "permit", idempotencyKey: "click-0007" });
      assert.equal(first.status, 201);
      const ben = yield* resident("ben@example.test", "10.0.0.2");
      const full = yield* ben.call<{ code: string }>("POST", "/api/batches", { request: "permit", idempotencyKey: "click-0008" });
      assert.equal(full.status, 503);
      assert.equal(full.body.code, "busy");
      assert.equal(db.issuancesOfPerson("ben").length, 0);
      fake.hold = false;
      fake.release();
    },
    { runner: { capacity: 1, workers: 1 } },
  ));

test("staff revoke and reissue; residents cannot request a revoked credential again", () =>
  withIssuer(function* ({ issuer, fake, resident, staff, client }) {
    const ana = yield* resident();
    const made = yield* ana.call<BatchView>("POST", "/api/batches", { request: "permit", idempotencyKey: "click-0009" });
    yield* issuer.runner.idle();
    fake.acceptAll();
    yield* issuer.runner.poll();
    const id = made.body.issuances[0]!.id;

    const anon = client();
    assert.equal((yield* anon.call("POST", `/api/staff/issuances/${id}/revoke`, {})).status, 401);
    assert.equal((yield* ana.call("POST", `/api/staff/issuances/${id}/revoke`, {})).status, 401, "a resident is not staff");

    const desk = yield* staff();
    const listed = yield* desk.call<{ issuances: { id: string; state: string }[] }>("GET", "/api/staff/issuances");
    assert.equal(listed.body.issuances[0]!.id, id);
    const revoked = yield* desk.call<{ state: string }>("POST", `/api/staff/issuances/${id}/revoke`, {});
    assert.equal(revoked.body.state, "revoking");
    assert.equal((yield* desk.call("POST", `/api/staff/issuances/${id}/reissue`, {})).status, 409, "still active while revoking");
    fake.finishRevocations();
    yield* issuer.runner.poll();
    assert.equal(issuer.runner && (yield* ana.call<MeView>("GET", "/api/me")).body.latest.permit!.state, "revoked");

    const again = yield* ana.call("POST", "/api/batches", { request: "permit", idempotencyKey: "click-0010" });
    assert.equal(again.status, 409);
    const reissued = yield* desk.call<BatchView>("POST", `/api/staff/issuances/${id}/reissue`, {});
    assert.equal(reissued.status, 201);
    const twice = yield* desk.call<BatchView>("POST", `/api/staff/issuances/${id}/reissue`, {});
    assert.equal(twice.body.id, reissued.body.id, "reissue is idempotent per revoked credential");
    yield* issuer.runner.idle();
    assert.equal(fake.issueCalls.length, 2);
  }));

test("polling stops while nothing is open and a failed list read changes nothing", () =>
  withIssuer(
    function* ({ issuer, fake, resident }) {
      const ana = yield* resident();
      yield* ana.call("POST", "/api/batches", { request: "permit", idempotencyKey: "click-0011" });
      yield* issuer.runner.idle();
      fake.down = true;
      yield* issuer.runner.poll();
      const me = yield* ana.call<MeView>("GET", "/api/me");
      assert.equal(me.body.latest.permit!.state, "pending");
      fake.down = false;
      fake.acceptAll();
      yield* issuer.runner.poll();
      const calls = fake.listCalls;
      yield* issuer.runner.poll();
      assert.equal(fake.listCalls, calls, "no read when nothing is open");
      void spawn;
    },
  ));

test("a pending issuance reports its step from the queue to diddaemon's operation", () =>
  withIssuer(
    function* ({ issuer, fake, resident }) {
      const ana = yield* resident();
      const stepsOf = function* () {
        const me = yield* ana.call<MeView>("GET", "/api/me");
        return Object.fromEntries(Object.values(me.body.latest).map((item) => [item.offering, item.step]));
      };
      fake.hold = true;
      yield* ana.call("POST", "/api/batches", { request: "everything", idempotencyKey: "click-0012" });
      yield* fake.arrived();
      assert.deepEqual(yield* stepsOf(), { permit: "submitting", residence: "queued", license: "queued" });

      fake.hold = false;
      fake.release();
      yield* issuer.runner.idle();
      assert.deepEqual(yield* stepsOf(), { permit: "delivering", residence: "delivering", license: "delivering" });

      yield* issuer.runner.poll();
      assert.deepEqual(yield* stepsOf(), { permit: "delivering", residence: "delivering", license: "delivering" }, "still pending at diddaemon");

      fake.acceptAll();
      yield* issuer.runner.poll();
      assert.deepEqual(yield* stepsOf(), { permit: null, residence: null, license: null });
    },
    { runner: { workers: 1 } },
  ));

test("the client's listed credentials map to the runner's view", () => {
  const row: IssuerCredential = {
    operationId: "6f1c2b9e-1111-4c1e-9a55-0d3c2f1e7a10", state: "issued", reason: null, expiredPhase: null, schema: "Eschema", holder: "Eholder",
    attributes: {}, said: "Ecredential", registry: "Eregistry", revocation: null, issuedAt: "2026-12-16T00:00:00Z",
  };
  assert.deepEqual(remoteCredential(row), { operationId: row.operationId, state: "issued", reason: null, expiredPhase: null, said: "Ecredential" });
});
