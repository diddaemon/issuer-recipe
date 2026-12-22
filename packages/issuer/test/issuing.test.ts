import { test } from "node:test";
import assert from "node:assert/strict";
import type { IssuanceState, IssuanceStep, IssuanceView, MeView } from "../src/core/index.ts";
import { credentialsOf, isDue, issuePhase, issuePlan, progressCounts, withQueued } from "../src/react/state/issuing.ts";
import { definition, PEOPLE } from "./fixtures.ts";

const issuance = (offering: string, state: IssuanceState, step: IssuanceStep | null = null, batch = "bat_1"): IssuanceView => ({
  id: `id-${offering}`, batch, offering, state, step, failure: null, reason: null, said: null, updatedAt: "2026-12-22T00:00:00.000Z",
});

const ana = PEOPLE[0]!;
const me = (latest: MeView["latest"], records = ana.records) => ({ records, latest });
const everything = (latest: MeView["latest"], records = ana.records) => credentialsOf(definition(), me(latest, records), "everything");

test("a request's credentials come in the definition's order with the person's record and latest issuance", () => {
  const credentials = everything({ residence: issuance("residence", "issued") });
  assert.deepEqual(credentials.map((item) => item.offering.id), ["permit", "residence", "license"]);
  assert.deepEqual(credentials.map((item) => item.issuance?.state ?? null), [null, "issued", null]);
  assert.deepEqual(credentials[0]!.record, ana.records.permit);
  assert.deepEqual(credentialsOf(definition(), me({}), "license").map((item) => item.offering.id), ["license"]);
  assert.deepEqual(credentialsOf(definition(), me({}), "nothing"), []);
});

test("a credential is due when there is a record and it is neither held nor revoked", () => {
  const due = (state: IssuanceState | null) => isDue(everything(state ? { permit: issuance("permit", state) } : {})[0]!);
  assert.deepEqual(
    ([null, "pending", "issued", "revoking", "revoked", "failed", "expired"] as const).map(due),
    [true, false, false, false, false, true, true],
  );
  assert.equal(isDue(everything({}, { permit: ana.records.permit! })[1]!), false, "no record for it");
});

test("one click retries each batch that holds a failure and starts a batch for what was never tried", () => {
  assert.deepEqual(issuePlan(everything({})), { retry: [], startNew: true });
  const partly = everything({
    permit: issuance("permit", "failed", null, "bat_1"),
    residence: issuance("residence", "expired", null, "bat_1"),
    license: issuance("license", "issued", null, "bat_2"),
  });
  assert.deepEqual(issuePlan(partly), { retry: ["bat_1"], startNew: false });
  assert.deepEqual(issuePlan(everything({ permit: issuance("permit", "failed") })), { retry: ["bat_1"], startNew: true });
});

test("queued credentials show at once, and the server's own answer replaces them", () => {
  const before = { license: issuance("license", "failed") };
  const queued = withQueued(before, ["permit", "license"]);
  assert.deepEqual([queued.permit!.state, queued.permit!.step], ["pending", "queued"]);
  assert.deepEqual([queued.license!.state, queued.license!.step], ["pending", "queued"]);
  assert.equal(before.license.state, "failed", "the latest issuances themselves are not changed");

  const answered = { permit: issuance("permit", "pending", "delivering") };
  assert.equal(withQueued(answered, ["permit"]).permit, answered.permit);
});

test("the button's phase follows the credentials: sending, then retry, ready or done", () => {
  const phase = (latest: MeView["latest"], submitting = false) => issuePhase(everything(latest), submitting);
  assert.equal(phase({}), "ready");
  assert.equal(phase({}, true), "sending");
  assert.equal(phase({ permit: issuance("permit", "pending", "submitting") }), "sending");
  const rest = { residence: issuance("residence", "issued"), license: issuance("license", "issued") };
  assert.equal(phase({ ...rest, permit: issuance("permit", "pending", "delivering") }), "sending", "pending is not yet in the wallet");
  assert.equal(phase({ ...rest, permit: issuance("permit", "issued") }), "done");
  assert.equal(phase({ ...rest, permit: issuance("permit", "issued"), license: issuance("license", "failed") }), "retry");
  assert.equal(phase({ ...rest, permit: issuance("permit", "revoked") }), "done");
});

test("progress counts every credential of the request, started or not", () => {
  const counts = progressCounts(everything({ permit: issuance("permit", "issued"), license: issuance("license", "pending", "queued") }));
  assert.deepEqual(counts, { total: 3, issued: 1, pending: 1, failed: 0, revoked: 0 });
});
