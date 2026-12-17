/**
 * An existing Hono app with the issuer mounted under /issuer. Run `npm run build` first.
 * Uses the in-memory stand-in for diddaemon and the stock app's definition; a real app passes
 * its own definition and diddaemon login.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { main, suspend } from "effection";
import { createIssuer, openSqliteStore, parsePeople, useDemoConnection } from "@diddaemon/issuer/server";
import { definition, schemas } from "../../app/definition.ts";

await main(function* () {
  const store = openSqliteStore(":memory:");
  store.importPeople(parsePeople(JSON.parse(readFileSync(new URL("../../app/seed.json", import.meta.url), "utf8"))));
  const issuer = yield* createIssuer({
    definition,
    schemas,
    diddaemon: { connection: yield* useDemoConnection() },
    records: store,
    store,
    basePath: "/issuer",
    sessionSecret: randomBytes(32).toString("hex"),
    passcode: null,
    staffPasscode: process.env.STAFF_PASSCODE ?? randomBytes(12).toString("hex"),
  });

  const app = new Hono();
  app.all("/issuer/api/*", (c) => issuer.fetch(c.req.raw));
  app.get("/issuer/oobi/*", (c) => issuer.fetch(c.req.raw));
  app.use("/assets/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));

  const server = serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8793), hostname: "127.0.0.1" });
  console.log(`Neighborhood Hub with the issuer at http://127.0.0.1:${process.env.PORT ?? 8793}/issuer/`);
  try {
    yield* suspend();
  } finally {
    server.close();
  }
});
