import { readFileSync } from "node:fs";
import { join } from "node:path";
import { suspend, type Operation } from "effection";
import type { IssuerDefinition } from "../core/definition.ts";
import { useDemoConnection } from "./demo.ts";
import { createIssuer } from "./issuer.ts";
import { staticAssets, useNodeServer } from "./node.ts";
import { openSqliteStore, parsePeople } from "./store.ts";

/**
 * The standalone app's settings, from the environment. Secrets come from files named by
 * `*_FILE` variables and are never logged.
 *
 * PORT, HOST, DD_ORIGIN, DD_TENANT, DD_HOLDER_TENANT, ORG_EMAIL, ORG_PASSWORD_FILE,
 * PORTAL_PASSCODE_FILE, STAFF_PASSCODE_FILE, SESSION_SECRET_FILE, DATA_DIR, SEED_FILE,
 * WALLET_URL, TRUST_PROXY=1. DD_DEMO=1 replaces diddaemon with an in-memory stand-in.
 */
export interface AppConfig {
  port: number;
  host: string;
  diddaemon:
    | { demo: true }
    | { demo: false; origin: string; tenant: string; email: string; password: string };
  holderTenant?: string;
  passcode: string;
  staffPasscode: string;
  sessionSecret: string;
  dataDir: string;
  seedFile?: string;
  walletUrl: string | null;
  trustProxy: boolean;
}

export function configFromEnv(env: Record<string, string | undefined>): AppConfig {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
  };
  const secret = (name: string) => {
    const path = need(name);
    const value = readFileSync(path, "utf8").trim();
    if (!value) throw new Error(`${name} names an empty file`);
    return value;
  };
  const demo = env.DD_DEMO === "1";
  if (demo && env.DD_ORIGIN) throw new Error("Set DD_DEMO=1 or DD_ORIGIN, not both");
  return {
    port: Number(env.PORT ?? "8080"),
    host: env.HOST ?? "127.0.0.1",
    diddaemon: demo
      ? { demo: true }
      : { demo: false, origin: need("DD_ORIGIN"), tenant: need("DD_TENANT"), email: need("ORG_EMAIL"), password: secret("ORG_PASSWORD_FILE") },
    holderTenant: env.DD_HOLDER_TENANT?.trim() || undefined,
    passcode: secret("PORTAL_PASSCODE_FILE"),
    staffPasscode: secret("STAFF_PASSCODE_FILE"),
    sessionSecret: secret("SESSION_SECRET_FILE"),
    dataDir: need("DATA_DIR"),
    seedFile: env.SEED_FILE?.trim() || undefined,
    walletUrl: env.WALLET_URL?.trim() || null,
    trustProxy: env.TRUST_PROXY === "1",
  };
}

/** Run a white-label issuer as a standalone Node server, until the process stops. */
export function* runIssuerApp(options: {
  definition: IssuerDefinition;
  schemas: Uint8Array[];
  /** The built React app. */
  staticDir: string;
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
}): Operation<void> {
  const log = options.log ?? ((line: string) => console.log(line));
  const config = configFromEnv(options.env ?? process.env);
  const store = openSqliteStore(join(config.dataDir, "issuer.sqlite"));
  try {
    if (config.seedFile) {
      const people = parsePeople(JSON.parse(readFileSync(config.seedFile, "utf8")));
      store.importPeople(people);
      log(`seed: ${people.length} people`);
    }
    const setting = config.diddaemon;
    if (setting.demo) log("DD_DEMO=1: diddaemon is an in-memory stand-in; nothing real is issued");
    const holderTenant = config.holderTenant;
    const diddaemon = setting.demo
      ? { connection: yield* useDemoConnection(), holderTenant }
      : { origin: setting.origin, tenant: setting.tenant, email: setting.email, password: setting.password, holderTenant };
    const issuer = yield* createIssuer({
      definition: options.definition,
      schemas: options.schemas,
      diddaemon,
      records: store,
      store,
      sessionSecret: config.sessionSecret,
      passcode: config.passcode,
      staffPasscode: config.staffPasscode,
      trustProxy: config.trustProxy,
      walletUrl: config.walletUrl,
      assets: staticAssets(options.staticDir),
      log,
    });
    const { port } = yield* useNodeServer(issuer.fetch, { port: config.port, host: config.host });
    log(`${options.definition.brand.name} issuer ${issuer.aid} on http://${config.host}:${port}`);
    yield* suspend();
  } finally {
    store.close();
  }
}
