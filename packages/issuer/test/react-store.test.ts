import { test } from "node:test";
import assert from "node:assert/strict";
import type { BatchView, IssuanceView, MeView, PublicIssuer, SessionView, StaffView } from "../src/core/index.ts";
import { ApiFailure } from "../src/react/data/api.ts";
import type { IssuerApi } from "../src/react/data/client.ts";
import { IssuerStore } from "../src/react/state/store.ts";
import type { Clock } from "../src/react/state/resource.ts";
import { definition, PEOPLE } from "./fixtures.ts";

const ana = PEOPLE[0]!;
const person = { id: "ana", displayName: "Ana Example", maskedEmail: "a***@example.test" };
const SIGNED_IN: SessionView = { gate: true, person };
const SIGNED_OUT: SessionView = { gate: true, person: null };
const signedOutError = new ApiFailure(401, "signed_out", "Sign in first.");
const busy = new ApiFailure(503, "busy", "The issuer is busy. Try again in a moment.");
const noClock: Clock = { after: () => () => {} };

const issuance = (offering: string, state: IssuanceView["state"], batch = "bat_1"): IssuanceView => ({
  id: `id-${offering}`, batch, offering, state, step: null, failure: null, reason: null, said: null, updatedAt: "2026-12-22T00:00:00.000Z",
});
const meWith = (latest: MeView["latest"] = {}): MeView => ({ person, records: ana.records, latest });
const staffRow = (state: IssuanceView["state"]) => ({ ...issuance("permit", state), person: { id: "ana", displayName: "Ana Example", email: ana.email } });
const staffView = (state: IssuanceView["state"]): StaffView => ({ issuances: [staffRow(state)], people: [] });

/** The API as a script: each route answers what the test set, and every call is recorded in order. */
class FakeApi implements IssuerApi {
  readonly calls: string[] = [];
  sessionNow: SessionView = SIGNED_OUT;
  meNow: MeView | ApiFailure = meWith();
  staffNow = false;
  staffViewNow: StaffView | ApiFailure = staffView("issued");
  failing = new Map<string, ApiFailure>();

  async #answer<T>(call: string, value: T | ApiFailure): Promise<T> {
    this.calls.push(call);
    const failure = this.failing.get(call.split(" ")[0]!);
    if (failure) throw failure;
    if (value instanceof ApiFailure) throw value;
    return value;
  }
  issuer = () => this.#answer("issuer", { id: "example", name: "Example State", aid: "EAid", offerings: [], definition: definition(), walletUrl: null } satisfies PublicIssuer);
  session = () => this.#answer("session", this.sessionNow);
  signIn = (email: string) => this.#answer(`signIn ${email}`, SIGNED_IN);
  signOut = () => this.#answer("signOut", SIGNED_OUT);
  me = () => this.#answer("me", this.meNow);
  createBatch = (request: string) => this.#answer(`createBatch ${request}`, {} as BatchView);
  retryBatch = (id: string) => this.#answer(`retryBatch ${id}`, {} as BatchView);
  staffSession = () => this.#answer("staffSession", { staff: this.staffNow });
  staffSignIn = () => this.#answer("staffSignIn", { staff: true });
  staffSignOut = () => this.#answer("staffSignOut", { staff: false });
  staffIssuances = () => this.#answer("staffIssuances", this.staffViewNow);
  revoke = (id: string) => this.#answer(`revoke ${id}`, issuance("permit", "revoking"));
  reissue = (id: string) => this.#answer(`reissue ${id}`, {} as BatchView);
  issueTo = (who: string, offering: string) => this.#answer(`issueTo ${who} ${offering}`, {} as BatchView);
}

const setup = () => {
  const api = new FakeApi();
  return { api, store: new IssuerStore(api, noClock) };
};

test("the first reads go out together, and a signed-in person's records with them", async () => {
  const { api, store } = setup();
  api.sessionNow = SIGNED_IN;
  store.preload();
  assert.deepEqual(api.calls, ["issuer", "session"], "neither waits for the other");
  await store.session.read();
  assert.deepEqual(api.calls, ["issuer", "session", "me"], "the records were asked for without a page asking");
  assert.equal((await store.me.read()).person.id, "ana");
});

test("sign-in shows the session only once the records are loaded, so the page changes once", async () => {
  const { api, store } = setup();
  await store.session.read();
  const sessionWhenRecordsArrived: (SessionView["person"] | undefined)[] = [];
  store.me.subscribe(() => {
    const session = store.session.getSnapshot();
    if (store.me.getSnapshot().status === "ready") sessionWhenRecordsArrived.push(session.status === "ready" ? session.value.person : undefined);
  });
  await store.signIn("ana@example.test");
  assert.deepEqual(sessionWhenRecordsArrived, [null]);
  assert.deepEqual(store.session.getSnapshot(), { status: "ready", value: SIGNED_IN, refreshError: null });
  assert.deepEqual(api.calls.slice(-2), ["signIn ana@example.test", "me"]);
});

test("a refused sign-in rejects and changes nothing", async () => {
  const { api, store } = setup();
  await store.session.read();
  const refused = new ApiFailure(404, "no_record", "We could not find a record for that email.");
  api.failing.set("signIn", refused);
  await assert.rejects(store.signIn("nobody@example.test"), refused);
  assert.deepEqual(store.session.getSnapshot(), { status: "ready", value: SIGNED_OUT, refreshError: null });
  assert.equal(store.me.getSnapshot().status, "pending");
});

test("a session that ended on the server signs the page out", async () => {
  const { api, store } = setup();
  store.session.set(SIGNED_IN);
  store.me.set(meWith());
  api.meNow = signedOutError;
  await store.me.refresh();
  assert.deepEqual(store.session.getSnapshot(), { status: "ready", value: SIGNED_OUT, refreshError: null });
  assert.equal(store.me.getSnapshot().status, "pending");
});

test("issuing retries failed batches, starts the untried, and reads the records again", async () => {
  const { api, store } = setup();
  store.me.set(meWith({ permit: issuance("permit", "failed", "bat_7") }));
  await store.issue("everything");
  assert.deepEqual(api.calls, ["issuer", "retryBatch bat_7", "createBatch everything", "me"]);
});

test("a refused issue still reads the records again, and rejects with the reason", async () => {
  const { api, store } = setup();
  store.me.set(meWith());
  api.failing.set("createBatch", busy);
  await assert.rejects(store.issue("everything"), busy);
  assert.equal(api.calls.at(-1), "me");
});

test("staff sign-in loads the list before it shows as signed in; a revoke reads the list again even when refused", async () => {
  const { api, store } = setup();
  await store.staffSession.read();
  await store.staffSignIn("passcode");
  assert.deepEqual(api.calls, ["staffSession", "staffSignIn", "staffIssuances"]);
  assert.deepEqual(store.staffSession.getSnapshot(), { status: "ready", value: true, refreshError: null });

  api.staffViewNow = staffView("revoking");
  await store.revoke("id-permit");
  assert.deepEqual(api.calls.slice(-2), ["revoke id-permit", "staffIssuances"]);
  const list = store.staffIssuances.getSnapshot();
  assert.equal(list.status === "ready" && list.value.issuances[0]!.state, "revoking");

  api.failing.set("revoke", busy);
  await assert.rejects(store.revoke("id-permit"), busy);
  assert.equal(api.calls.at(-1), "staffIssuances");
});

test("a staff session that ended on the server shows the sign-in again", async () => {
  const { api, store } = setup();
  store.staffSession.set(true);
  store.staffIssuances.set(staffView("issued"));
  api.staffViewNow = new ApiFailure(401, "staff_only", "Staff sign-in is required.");
  await store.staffIssuances.refresh();
  assert.deepEqual(store.staffSession.getSnapshot(), { status: "ready", value: false, refreshError: null });
});
