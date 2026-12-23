import { defineConfig } from "@playwright/test";

// The loading states of the stock app, against the demo server and its in-memory stand-in for
// diddaemon. Build first: `npm run test:browser` at the repository root does both.
export default defineConfig({
  testDir: "tests/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  use: { baseURL: "http://127.0.0.1:8793", viewport: { width: 1280, height: 900 } },
  webServer: {
    command: "node scripts/demo.ts",
    url: "http://127.0.0.1:8793/healthz",
    reuseExistingServer: false,
    env: { PORT: "8793" },
    stdout: "ignore",
  },
});
