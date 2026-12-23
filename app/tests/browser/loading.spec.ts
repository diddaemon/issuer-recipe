import { expect, test, type Locator, type Page } from "@playwright/test";

const PASSCODE = "example";
const STAFF_PASSCODE = "example-staff";
const ALEX = "alex.rivera@example.test";
const SAM = "sam.okafor@example.test";
const SET = "/get/starter-kit";

/**
 * Hold every `method` request to `path` until released, so a test looks at the page while the
 * request is in flight for exactly as long as it needs. Later requests pass straight through.
 */
async function hold(page: Page, path: string, method = "GET") {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() !== method) return route.fallback();
      await released;
      await route.fallback();
    },
  );
  return { release };
}

/** Answer the next `method` request to `path` with an API error, once. */
async function refuseOnce(page: Page, path: string, method: string, status: number, message: string) {
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() !== method) return route.fallback();
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ code: "unavailable", message }) });
    },
    { times: 1 },
  );
}

async function openGate(page: Page) {
  const answer = await page.request.post("/api/gate", { data: { passcode: PASSCODE } });
  expect(answer.status()).toBe(200);
}

async function signIn(page: Page, email: string) {
  await openGate(page);
  const answer = await page.request.post("/api/session", { data: { email } });
  expect(answer.status()).toBe(200);
}

async function staffSignIn(page: Page) {
  await openGate(page);
  const answer = await page.request.post("/api/staff/session", { data: { passcode: STAFF_PASSCODE } });
  expect(answer.status()).toBe(200);
}

const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true });

/** Where an element is on the page, whatever the scroll position. */
const box = (locator: Locator) =>
  locator.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const round = (value: number) => Math.round(value * 10) / 10;
    return { x: round(rect.x + window.scrollX), y: round(rect.y + window.scrollY), width: round(rect.width), height: round(rect.height) };
  });

test("the passcode gate says it is checking and takes one submission", async ({ page }) => {
  await page.goto("/");
  // Count submissions and keep the page where it is, so it can be looked at mid-submission.
  await page.evaluate(() => {
    const counter = window as unknown as { submissions: number };
    counter.submissions = 0;
    document.querySelector("form")!.addEventListener("submit", (event) => {
      if (!event.defaultPrevented) counter.submissions++;
      event.preventDefault();
    });
  });
  const passcode = page.getByLabel("Passcode");
  await passcode.fill(PASSCODE);
  const idle = await box(page.getByRole("button", { name: "Continue" }));
  await passcode.press("Enter");
  const checking = page.getByRole("button", { name: "Checking…" });
  await expect(checking).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("status")).toHaveText("Checking your passcode…");
  expect(await box(checking)).toEqual(idle);
  await passcode.press("Enter");
  expect(await page.evaluate(() => (window as unknown as { submissions: number }).submissions)).toBe(1);
  await shot(page, "gate-checking");

  // Left alone, the same form opens the gate.
  await page.reload();
  await page.getByLabel("Passcode").fill(PASSCODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".issuer-header")).toBeVisible();
});

test("the first load shows the page's skeleton, then the page", async ({ page }) => {
  await openGate(page);
  const issuer = await hold(page, "/api/issuer");
  await page.goto("/");
  await expect(page.getByRole("status")).toHaveText("Loading…");
  await expect(page.locator(".issuer-shell-skeleton [aria-busy=true]")).toBeVisible();
  await shot(page, "first-load");
  issuer.release();
  await expect(page.getByRole("heading", { level: 1, name: "Example State" })).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
});

test("a slow first load says so", async ({ page }) => {
  await openGate(page);
  await page.clock.install();
  const issuer = await hold(page, "/api/issuer");
  await page.goto("/");
  await expect(page.getByRole("status")).toHaveText("Loading…");
  await page.clock.fastForward(8_000);
  await expect(page.getByRole("status")).toHaveText("Loading… This is taking longer than usual. Still working.");
  await shot(page, "first-load-slow");
  issuer.release();
  await expect(page.locator(".issuer-header")).toBeVisible();
});

test("a first load that fails says why and loads on Try again", async ({ page }) => {
  await openGate(page);
  await refuseOnce(page, "/api/issuer", "GET", 503, "The service is not available right now.");
  await page.goto("/");
  await expect(page.getByRole("alert")).toHaveText(/We could not load this page\. The service is not available right now\./);
  await shot(page, "first-load-failed");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".issuer-header")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("placeholders hold still for people who ask for reduced motion", async ({ page }) => {
  await openGate(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const issuer = await hold(page, "/api/issuer");
  await page.goto("/");
  const animation = (locator: Locator) => locator.first().evaluate((node) => getComputedStyle(node).animationName);
  expect(await animation(page.locator(".issuer-skeleton"))).toBe("none");
  issuer.release();
  await expect(page.locator(".issuer-header")).toBeVisible();
});

test("sign-in shows it is looking, keeps focus, and keeps the email after a refusal", async ({ page }) => {
  await openGate(page);
  await page.goto(SET);
  const email = page.getByLabel("Wallet email address");
  await email.fill("nobody@example.test");
  await email.press("Enter");
  await expect(page.getByRole("alert")).toHaveText(/could not find a record/);
  await expect(email).toHaveValue("nobody@example.test");

  const session = await hold(page, "/api/session", "POST");
  const idle = await box(page.getByRole("button", { name: "Find my record" }));
  await email.fill(ALEX);
  await email.press("Enter");
  const finding = page.getByRole("button", { name: "Finding your record…" });
  await expect(finding).toHaveAttribute("aria-disabled", "true");
  expect(await box(finding)).toEqual(idle);
  await expect(email).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Looking up your record…" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await shot(page, "sign-in-pending");
  session.release();
  await expect(page.getByText("Signed in as")).toBeVisible();
  await expect(page.getByRole("button", { name: "Issue all three" })).toBeVisible();
  await expect(page.locator(".issuer-page-body")).toBeFocused();
});

test("records load into a skeleton of the same shape", async ({ page }) => {
  await signIn(page, SAM);
  const me = await hold(page, "/api/me");
  await page.goto(SET);
  await expect(page.getByRole("status").filter({ hasText: "Loading your records…" })).toBeAttached();
  const cards = page.locator(".issuer-offering");
  await expect(cards).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "Library Card" })).toBeVisible();
  const before = [await box(cards.nth(0)), await box(cards.nth(1)), await box(cards.nth(2)), await box(page.locator(".issuer-issue"))];
  await shot(page, "records-loading");
  me.release();
  const issue = page.getByRole("button", { name: "Issue all three" });
  await expect(issue).toBeVisible();
  const after = [await box(cards.nth(0)), await box(cards.nth(1)), await box(cards.nth(2)), await box(page.locator(".issuer-issue"))];
  // Nothing moved or changed size by as much as half a pixel.
  for (const [index, place] of after.entries())
    for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(place[side] - before[index]![side])).toBeLessThan(0.5);
});

test("a refused issue reverts the progress it showed and says why", async ({ page }) => {
  await signIn(page, SAM);
  await page.goto(SET);
  await refuseOnce(page, "/api/batches", "POST", 503, "The issuer is busy. Try again in a moment.");
  await page.getByRole("button", { name: "Issue all three" }).click();
  await expect(page.getByRole("alert")).toHaveText("The issuer is busy. Try again in a moment.");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Issue all three" })).not.toHaveAttribute("aria-disabled", "true");
});

test("issuing a set shows each credential's step from the click to the wallet", async ({ page }) => {
  await signIn(page, ALEX);
  await page.goto(SET);
  const batches = await hold(page, "/api/batches", "POST");
  const issue = page.getByRole("button", { name: "Issue all three" });
  const idle = await box(issue);
  await issue.click();

  // Before the server has answered: the click already shows as three queued credentials.
  const sending = page.getByRole("button", { name: "Sending…" });
  await expect(sending).toHaveAttribute("aria-disabled", "true");
  await expect(sending).toBeFocused();
  expect(await box(sending)).toEqual(idle);
  await expect(page.getByRole("heading", { name: "0 of 3 issued" })).toBeVisible();
  const steps = page.locator(".issuer-progress-step");
  await expect(steps).toHaveText(["Waiting to start", "Waiting to start", "Waiting to start"]);
  await expect(page.getByRole("status").filter({ hasText: "This can take a minute or two." })).toBeVisible();
  await shot(page, "issuing-queued");

  batches.release();
  await expect(steps).toHaveText(Array(3).fill("Being prepared and offered to your wallet"));
  await expect(page.getByRole("button", { name: "Sending…" })).toHaveAttribute("aria-disabled", "true");
  await shot(page, "issuing-steps");
  await expect(page.getByRole("heading", { name: "3 of 3 issued" })).toBeVisible({ timeout: 20_000 });
  await expect(steps).toHaveText(["", "", ""]);
  await expect(page.getByRole("button", { name: "All sent to your wallet" })).toBeDisabled();
  await expect(page.locator(".issuer-spinner:visible")).toHaveCount(0);
});

test("issuing one credential says its step under the button", async ({ page }) => {
  await signIn(page, SAM);
  await page.goto("/departments/parking");
  const batches = await hold(page, "/api/batches", "POST");
  await page.getByRole("button", { name: "Send to my wallet" }).click();
  await expect(page.getByRole("button", { name: "Sending…" })).toBeFocused();
  await expect(page.locator(".issuer-offering .issuer-status-line")).toHaveText("Waiting to start. This can take a minute or two. Keep this page open; it updates on its own.");
  await expect(page.locator(".issuer-offering .issuer-badge")).toHaveText("Sending");
  await shot(page, "issuing-one");
  batches.release();
  await expect(page.locator(".issuer-offering .issuer-badge")).toHaveText("Issued", { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Sent to your wallet" })).toBeDisabled();
});

test("staff sign-in and the staff list show their waits", async ({ page }) => {
  await openGate(page);
  await page.goto("/staff");
  const session = await hold(page, "/api/staff/session", "POST");
  await page.getByLabel("Staff passcode").fill(STAFF_PASSCODE);
  await page.getByLabel("Staff passcode").press("Enter");
  await expect(page.getByRole("button", { name: "Signing in…" })).toHaveAttribute("aria-disabled", "true");
  session.release();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();

  const list = await hold(page, "/api/staff/issuances");
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "Loading the issued credentials…" })).toBeAttached();
  await expect(page.locator(".issuer-table [aria-hidden=true].issuer-skeleton").first()).toBeVisible();
  await shot(page, "staff-loading");
  list.release();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();

  const again = await hold(page, "/api/staff/issuances");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("button", { name: "Refreshing…" })).toBeFocused();
  await expect(page.locator(".issuer-table")).toHaveAttribute("aria-busy", "true");
  again.release();
  await expect(page.locator(".issuer-table")).toHaveAttribute("aria-busy", "false");
});

test("revoke shows at once, keeps focus in the row, and ends at Issue again", async ({ page }) => {
  await staffSignIn(page);
  const issued = await page.request.post("/api/staff/issuances", { data: { person: "sam-okafor", offering: "library", idempotencyKey: "browser-revoke-1" } });
  expect(issued.status()).toBe(201);
  const stateOfLibraryCard = async () => {
    const view = (await (await page.request.get("/api/staff/issuances")).json()) as { issuances: { offering: string; state: string }[] };
    return view.issuances.find((item) => item.offering === "library")?.state;
  };
  await expect.poll(stateOfLibraryCard, { timeout: 20_000 }).toBe("issued");

  await page.goto("/staff");
  const row = page.getByRole("row").filter({ hasText: "Sam Okafor" }).filter({ hasText: "Library Card" });
  const revoke = await hold(page, `/api/staff/issuances/${await libraryCardId(page)}/revoke`, "POST");
  await row.getByRole("button", { name: /Revoke/ }).click();
  await expect(row.locator(".issuer-badge")).toHaveText("Being revoked");
  await expect(row.getByRole("button", { name: "Revoking…" })).toBeFocused();
  await shot(page, "staff-revoking");
  revoke.release();
  await expect(row.locator(".issuer-badge")).toHaveText("Revoked", { timeout: 20_000 });
  await expect(row.getByRole("button", { name: /Issue .* again/ })).toBeVisible();
  await expect(row.locator(".issuer-row-actions")).toBeFocused();
});

async function libraryCardId(page: Page): Promise<string> {
  const view = (await (await page.request.get("/api/staff/issuances")).json()) as { issuances: { id: string; offering: string }[] };
  return view.issuances.find((item) => item.offering === "library")!.id;
}
