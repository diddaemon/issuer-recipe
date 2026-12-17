/**
 * Run the stock app on http://127.0.0.1:8791 with an in-memory stand-in for diddaemon and
 * throwaway secrets in a temporary directory. Build first: npm run build.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { main } from "effection";
import { runIssuerApp } from "@diddaemon/issuer/server";
import { definition, schemas } from "../definition.ts";

const dir = mkdtempSync(join(tmpdir(), "example-state-"));
const file = (name: string, value: string) => {
  const path = join(dir, name);
  writeFileSync(path, value, { mode: 0o600 });
  return path;
};
const portal = process.env.DEMO_PASSCODE ?? "example";
console.log(`portal passcode: ${portal === "example" ? "example" : "(from DEMO_PASSCODE)"}; staff passcode: example-staff`);

await main(() =>
  runIssuerApp({
    definition,
    schemas,
    staticDir: new URL("../dist", import.meta.url).pathname,
    env: {
      PORT: process.env.PORT ?? "8791",
      DD_DEMO: "1",
      PORTAL_PASSCODE_FILE: file("portal", portal),
      STAFF_PASSCODE_FILE: file("staff", "example-staff"),
      SESSION_SECRET_FILE: file("secret", randomBytes(32).toString("hex")),
      DATA_DIR: dir,
      SEED_FILE: new URL("../seed.json", import.meta.url).pathname,
    },
  }),
);
