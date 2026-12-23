import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { until } from "effection";
import type { PublicIssuer, SessionView } from "../src/core/index.ts";
import { PASSCODE, SECRET, STAFF, withIssuer } from "./harness.ts";
import { SCHEMAS } from "./fixtures.ts";

test("public routes: issuer, schema OOBIs, health; every answer says noindex", () =>
  withIssuer(function* ({ client, fake }) {
    const c = client();
    const issuer = yield* c.call<PublicIssuer>("GET", "/api/issuer");
    assert.equal(issuer.status, 200);
    assert.equal(issuer.body.aid, fake.aid);
    assert.deepEqual(issuer.body.offerings.map((item) => item.id), ["permit", "residence", "license"]);
    const said = issuer.body.offerings[0]!.schema;
    const oobi = yield* c.send("GET", `/oobi/${said}`);
    assert.equal(oobi.headers.get("content-type"), "application/schema+json");
    assert.deepEqual(new Uint8Array(yield* until(oobi.arrayBuffer())), SCHEMAS.permit);
    assert.equal((yield* c.send("GET", "/oobi/Eunknown")).status, 404);
    const health = yield* c.send("GET", "/healthz");
    assert.equal(health.status, 200);
    for (const response of [oobi, health]) assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.match(yield* until((yield* c.send("GET", "/robots.txt")).text()), /Disallow: \//);
  }));

test("the gate: pages show only the passcode form, the API refuses, and the cookie is HttpOnly and Strict", () =>
  withIssuer(function* ({ client }) {
    const c = client();
    const page = yield* c.send("GET", "/departments/permits-office", { headers: { accept: "text/html" } });
    assert.equal(page.status, 401);
    const html = yield* until(page.text());
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
    assert.match(html, /name="passcode"/);
    assert.match(html, /value="\/departments\/permits-office"/);
    assert.match(html, /A demonstration. Not a government service./);
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
    const allowed = `script-src 'sha256-${createHash("sha256").update(script).digest("base64")}';`;
    assert.ok(page.headers.get("content-security-policy")!.includes(allowed), "only the gate's own script may run");
    assert.match(html, /<p class="status" role="status" id="gate-status"><\/p>/);
    assert.equal((yield* c.call("GET", "/api/me")).status, 401);
    assert.equal((yield* c.call("POST", "/api/session", { email: "ana@example.test" })).status, 401);
    assert.deepEqual((yield* c.call<SessionView>("GET", "/api/session")).body, { gate: false, person: null });

    const wrong = yield* c.send("POST", "/api/gate", { form: { passcode: "nope", next: "/x" } });
    assert.equal(wrong.status, 401);
    assert.match(yield* until(wrong.text()), /That passcode is not right/);

    const right = yield* c.send("POST", "/api/gate", { form: { passcode: PASSCODE, next: "/departments/permits-office" } });
    assert.equal(right.status, 303);
    assert.equal(right.headers.get("location"), "/departments/permits-office");
    const set = right.headers.getSetCookie()[0]!;
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
    assert.equal((yield* c.call<SessionView>("GET", "/api/session")).body.gate, true);

    const offsite = yield* client().send("POST", "/api/gate", { form: { passcode: PASSCODE, next: "//evil.test/x" } });
    assert.equal(offsite.headers.get("location"), "/");
  }));

test("sign-in finds a record by email only; no other identifier is asked", () =>
  withIssuer(function* ({ client }) {
    const c = client();
    yield* c.call("POST", "/api/gate", { passcode: PASSCODE });
    const missing = yield* c.call<{ code: string }>("POST", "/api/session", { email: "nobody@example.test" });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, "no_record");
    const found = yield* c.call<SessionView>("POST", "/api/session", { email: "ANA@example.test" });
    assert.deepEqual(found.body.person, { id: "ana", displayName: "Ana Example", maskedEmail: "a***@example.test" });
    const out = yield* c.call<SessionView>("DELETE", "/api/session");
    assert.deepEqual(out.body, { gate: true, person: null });
    assert.equal((yield* c.call("GET", "/api/me")).status, 401);
  }));

test("login attempts are limited per client: passcode, staff passcode and sign-in", () =>
  withIssuer(function* ({ client }) {
    const c = client("10.9.9.9");
    for (let i = 0; i < 6; i++) assert.equal((yield* c.call("POST", "/api/gate", { passcode: `wrong-${i}` })).status, 401);
    const blocked = yield* c.call<{ code: string }>("POST", "/api/gate", { passcode: PASSCODE });
    assert.equal(blocked.status, 429, "even the right passcode waits out the window");
    assert.equal((yield* client("10.9.9.10").call("POST", "/api/gate", { passcode: PASSCODE })).status, 200, "another client is not blocked");

    const s = client("10.9.9.11");
    for (let i = 0; i < 6; i++) yield* s.call("POST", "/api/staff/session", { passcode: `wrong-${i}` });
    assert.equal((yield* s.call("POST", "/api/staff/session", { passcode: STAFF })).status, 429);

    const r = client("10.9.9.12");
    yield* r.call("POST", "/api/gate", { passcode: PASSCODE });
    for (let i = 0; i < 6; i++) yield* r.call("POST", "/api/session", { email: `guess${i}@example.test` });
    assert.equal((yield* r.call("POST", "/api/session", { email: "ana@example.test" })).status, 429);
  }));

test("mutations refuse cross-site requests and non-JSON bodies", () =>
  withIssuer(function* ({ resident }) {
    const ana = yield* resident();
    const body = { request: "permit", idempotencyKey: "click-1000" };
    const foreign = yield* ana.send("POST", "/api/batches", { json: body, headers: { origin: "https://evil.test" } });
    assert.equal(foreign.status, 403);
    const fetchSite = yield* ana.send("POST", "/api/batches", { json: body, headers: { "sec-fetch-site": "cross-site" } });
    assert.equal(fetchSite.status, 403);
    const form = yield* ana.send("POST", "/api/batches", { form: { request: "permit", idempotencyKey: "click-1001" } });
    assert.equal(form.status, 415, "a cross-site form cannot send JSON, so a form is refused");
    const same = yield* ana.send("POST", "/api/batches", { json: body, headers: { origin: "http://issuer.test" } });
    assert.equal(same.status, 201);
  }));

test("forged and tampered cookies are ignored", () =>
  withIssuer(function* ({ resident, client }) {
    const ana = yield* resident();
    const [name, value] = [...ana.cookies][0]!;
    const forged = client();
    const payload = Buffer.from(JSON.stringify({ gate: true, person: "ben", exp: Date.now() + 1e6 })).toString("base64url");
    forged.cookies.set(name, `${payload}.${value.split(".")[1]}`);
    assert.equal((yield* forged.call("GET", "/api/me")).status, 401);
    const staffForged = client();
    staffForged.cookies.set("example_staff", value);
    assert.equal((yield* staffForged.call("GET", "/api/staff/issuances")).status, 401, "a resident cookie is not a staff cookie");
    void SECRET;
  }));

test("a person sees only their own batches", () =>
  withIssuer(function* ({ resident }) {
    const ana = yield* resident();
    const made = yield* ana.call<{ id: string }>("POST", "/api/batches", { request: "permit", idempotencyKey: "click-1002" });
    const ben = yield* resident("ben@example.test", "10.0.0.3");
    assert.equal((yield* ben.call("GET", `/api/batches/${made.body.id}`)).status, 404);
    assert.equal((yield* ben.call("POST", `/api/batches/${made.body.id}/retry`, {})).status, 404);
  }));

test("oversized bodies are refused", () =>
  withIssuer(function* ({ resident }) {
    const ana = yield* resident();
    const big = yield* ana.send("POST", "/api/batches", { json: { request: "permit", idempotencyKey: "click-1003", pad: "x".repeat(20_000) } });
    assert.equal(big.status, 413);
  }));

test("a session ends after eight hours", () => {
  let clock = Date.parse("2026-01-01T09:00:00Z");
  return withIssuer(
    function* ({ resident }) {
      const ana = yield* resident();
      assert.equal((yield* ana.call("GET", "/api/me")).status, 200);
      clock += 8 * 60 * 60 * 1000 + 1;
      assert.equal((yield* ana.call("GET", "/api/me")).status, 401);
    },
    { now: () => new Date(clock) },
  );
});
