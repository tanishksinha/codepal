import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "test-results/screenshots/phase1";
const CF_FIXTURE_BASE = "http://127.0.0.1:54398";
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";
const CRON_SECRET = process.env.LOCAL_CRON_SECRET ?? "local-e2e-cron-secret-32-chars-min";

async function expectNoSeriousA11yIssues(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(seriousOrCritical).toEqual([]);
}

function encodeBase64Url(str: string): string {
  return Buffer.from(str, "utf8").toString("base64url");
}

test.describe("Phase 1 Codeforces Core E2E (local Supabase + Redis + fixture CF)", () => {
  const admin = createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const redis = new Redis({ url: REDIS_URL, token: REDIS_TOKEN });

  let userId = "";
  const email = `e2e-cf-${String(Date.now())}@cockpit.local`;
  const password = "E2E-Phase1-Password-99!";

  test.beforeAll(async () => {
    await fetch(`${CF_FIXTURE_BASE}/__control/reset`, { method: "POST" });
    await redis.flushdb();

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "E2E Coder", user_name: "e2ecoder" },
    });
    if (created.error) {
      throw new Error(`Failed to seed E2E user: ${created.error.message}`);
    }
    userId = created.data.user.id;
  });

  test.afterAll(async () => {
    await fetch(`${CF_FIXTURE_BASE}/__control/reset`, { method: "POST" });
    if (userId) {
      await admin.auth.admin.deleteUser(userId);
    }
  });

  test("enforces auth on /api/cf/handle and /api/cron/cf-sync", async ({ request }) => {
    const unauthHandle = await request.get("/api/cf/handle?h=e2e_coder");
    expect(unauthHandle.status()).toBe(401);

    const unauthCron = await request.get("/api/cron/cf-sync");
    expect(unauthCron.status()).toBe(401);
  });

  test("completes onboarding, syncs respecting 2s limit, exercises /today, /contests, /upsolve, auto-solve, and outage/offline banners", async ({
    page,
    context,
  }) => {
    // Sign in seeded user and inject @supabase/ssr session cookie
    const anonClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await anonClient.auth.signInWithPassword({ email, password });
    expect(signIn.error).toBeNull();
    const session = signIn.data.session;
    expect(session).not.toBeNull();

    const cookieValue = `base64-${encodeBase64Url(JSON.stringify(session))}`;
    await context.addCookies([
      {
        name: "sb-127-auth-token",
        value: cookieValue,
        domain: "localhost",
        path: "/",
        httpOnly: false,
        sameSite: "Lax",
      },
    ]);

    // 1. Un-onboarded user visiting /today is redirected to /onboarding
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/today");
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(
      page.getByText("Two minutes of setup, then it stays out of your way."),
    ).toBeVisible();
    await expectNoSeriousA11yIssues(page);

    // 2. Live handle validation: bad handle shows error, valid handle shows rating & rank
    const step2Panel = page.getByRole("region", { name: "Step 2 — Connect Codeforces" });
    const handleInput = page.getByLabel("Codeforces handle");
    await handleInput.fill("no_such_user_zz9");
    await expect(step2Panel.getByRole("alert")).toContainText(/not found/i, { timeout: 10_000 });

    await handleInput.fill("e2e_coder");
    await expect(page.getByTestId("cf-handle-preview")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("cf-handle-preview")).toContainText("expert");
    await expect(page.getByTestId("cf-handle-preview")).toContainText("1620");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "onboarding-1440.png"),
      fullPage: true,
    });

    await page.getByRole("button", { name: "Continue" }).click();

    // 3. Step 3: confirm timezone & GitHub username -> submit -> terminal first-sync screen
    const tzSelect = page.getByLabel("Timezone", { exact: true });
    await expect(tzSelect).toBeVisible();
    await tzSelect.selectOption("Asia/Kolkata");
    await page.getByRole("button", { name: /Finish & start sync/i }).click();

    await expect(page.getByTestId("first-sync-terminal")).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "first-sync-1440.png"),
      fullPage: true,
    });

    // Wait for automatic transition to /today once partial/full sync lands
    await expect(page).toHaveURL(/\/today$/, { timeout: 35_000 });
    // Wait until sync finishes idle
    await expect
      .poll(
        async () => {
          const res = await page.request.get("/api/sync");
          const data = (await res.json()) as { status?: string };
          return data.status;
        },
        { timeout: 35_000, intervals: [1500, 2000] },
      )
      .toBe("idle");

    await page.reload({ waitUntil: "networkidle" });

    // 4. Verify Codeforces limiter respected the 2-second minimum spacing
    const tsRes = await fetch(`${CF_FIXTURE_BASE}/__control/timestamps`);
    const tsData = (await tsRes.json()) as { timestamps: number[]; minGapMs: number | null };
    expect(tsData.timestamps.length).toBeGreaterThanOrEqual(4);
    expect(tsData.minGapMs).not.toBeNull();
    if (tsData.minGapMs !== null) {
      expect(tsData.minGapMs).toBeGreaterThanOrEqual(2000);
    }

    // 5. /today assertions + axe + screenshots at 1440, 1024, 390
    await expect(
      page.getByRole("region", { name: "Next action — Contest starting soon" }),
    ).toBeVisible();
    await expect(page.getByTestId("today-status-line").first()).toContainText("cf ok");
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-1440.png"), fullPage: true });

    await page.setViewportSize({ width: 1024, height: 800 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-1024.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-390.png"), fullPage: true });

    // 6. /contests: countdowns, .ics download, Google Cal link, personal feed
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/contests");
    await expect(page.getByText("Codeforces Round 1142 (Div. 3)")).toBeVisible();
    await expect(page.getByRole("link", { name: "Google Cal" }).first()).toHaveAttribute(
      "href",
      /^https:\/\/calendar\.google\.com\/calendar\/render\?/,
    );

    const firstIcsHref = await page
      .getByRole("link", { name: ".ics" })
      .first()
      .getAttribute("href");
    expect(firstIcsHref).toMatch(/^\/api\/ics\/contest\/\d+$/);
    const icsResp = await page.request.get(firstIcsHref ?? "");
    expect(icsResp.status()).toBe(200);
    const icsText = await icsResp.text();
    expect(icsText).toContain("BEGIN:VCALENDAR");
    expect(icsText).toContain("TRIGGER:-PT1H");
    expect(icsText).toContain("TRIGGER:-PT10M");

    const feedUrl = await page.getByLabel("Personal calendar feed URL").inputValue();
    expect(feedUrl).toMatch(/\/api\/ics\/[A-Za-z0-9_-]+\.ics$/);
    const feedResp = await page.request.get(new URL(feedUrl).pathname);
    expect(feedResp.status()).toBe(200);
    expect(await feedResp.text()).toContain("BEGIN:VCALENDAR");

    const badFeedResp = await page.request.get("/api/ics/invalid_token_value_that_does_not_exist");
    expect(badFeedResp.status()).toBe(404);

    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "contests-1440.png"), fullPage: true });
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "contests-1024.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "contests-390.png"), fullPage: true });

    // 7. /upsolve: verify populated queue, note, dismiss+undo, snooze, solve, axe & screenshots
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/upsolve");
    const countText = await page.getByTestId("upsolve-count").textContent();
    const initialCount = Number.parseInt(countText ?? "0", 10);
    expect(initialCount).toBeGreaterThanOrEqual(4);

    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "upsolve-1440.png"), fullPage: true });
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "upsolve-1024.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "upsolve-390.png"), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });

    // Save note on 2279-B
    const row2279B = page.getByTestId("upsolve-row-2279-B");
    await expect(row2279B).toBeVisible();
    await row2279B.getByRole("button", { name: /^Note/i }).click();
    await page.getByPlaceholder(/Key observation/i).fill("Check greedy invariant");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(row2279B).toContainText("Check greedy invariant");

    // Dismiss + Undo restores row
    const row2261C = page.getByTestId("upsolve-row-2261-C");
    await expect(row2261C).toBeVisible();
    await row2261C.getByRole("button", { name: /Dismiss/i }).click();
    await expect(row2261C).not.toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row2261C).toBeVisible();

    // Snooze 2261-C for 1 day
    await row2261C.getByRole("button", { name: /Snooze/i }).click();
    await page.getByRole("button", { name: "1 day" }).click();
    await expect(row2261C).not.toBeVisible();

    // Mark 2261-D1 solved manually
    const row2261D1 = page.getByTestId("upsolve-row-2261-D1");
    await row2261D1.getByRole("button", { name: /Mark .* solved/i }).click();
    await expect(row2261D1).not.toBeVisible({ timeout: 5_000 });

    // 8. Idempotency: second sync adds zero duplicates
    const countBeforeSecondSync = Number.parseInt(
      (await page.getByTestId("upsolve-count").textContent()) ?? "0",
      10,
    );
    await redis.del(`sync:cooldown:${userId}`);
    const beforeSecondSync = (await (await page.request.get("/api/sync")).json()) as {
      lastSyncedAt?: string | null;
    };
    const secondSyncPost = page.waitForResponse(
      (res) =>
        res.url().endsWith("/api/sync") &&
        res.request().method() === "POST" &&
        Boolean(res.request().postData()?.includes('"manual"')),
    );
    await page.getByRole("button", { name: "Sync now" }).click();
    expect((await secondSyncPost).status()).toBe(202);
    await expect
      .poll(
        async () => {
          const res = await page.request.get("/api/sync");
          const data = (await res.json()) as { status?: string; lastSyncedAt?: string | null };
          return (
            data.status === "idle" &&
            data.lastSyncedAt !== null &&
            data.lastSyncedAt !== beforeSecondSync.lastSyncedAt
          );
        },
        { timeout: 30_000, intervals: [1500, 2000] },
      )
      .toBe(true);
    await page.reload();
    const countAfterSecondSync = Number.parseInt(
      (await page.getByTestId("upsolve-count").textContent()) ?? "0",
      10,
    );
    expect(countAfterSecondSync).toBe(countBeforeSecondSync);

    // 9. Auto-solve: solve 2279-B in practice on CF -> next sync auto-checks it off
    await fetch(`${CF_FIXTURE_BASE}/__control/add-ok`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contestId: 2279, index: "B", name: "Round 2279 B" }),
    });
    await redis.del(`sync:cooldown:${userId}`);
    const beforeAutoSolveSync = (await (await page.request.get("/api/sync")).json()) as {
      lastSyncedAt?: string | null;
    };
    const autoSolvePost = page.waitForResponse(
      (res) =>
        res.url().endsWith("/api/sync") &&
        res.request().method() === "POST" &&
        Boolean(res.request().postData()?.includes('"manual"')),
    );
    await page.getByRole("button", { name: "Sync now" }).click();
    expect((await autoSolvePost).status()).toBe(202);
    await expect
      .poll(
        async () => {
          const res = await page.request.get("/api/sync");
          const data = (await res.json()) as { status?: string; lastSyncedAt?: string | null };
          return (
            data.status === "idle" &&
            data.lastSyncedAt !== null &&
            data.lastSyncedAt !== beforeAutoSolveSync.lastSyncedAt
          );
        },
        { timeout: 30_000, intervals: [1500, 2000] },
      )
      .toBe(true);
    await page.reload();
    await expect(page.getByTestId("upsolve-row-2279-B")).not.toBeVisible();

    // 10. Codeforces down: stale data stays visible + exact SPEC section 12 banner
    await fetch(`${CF_FIXTURE_BASE}/__control/outage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ down: true }),
    });
    await redis.del(`sync:cooldown:${userId}`);
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect
      .poll(
        async () => {
          const res = await page.request.get("/api/sync");
          const data = (await res.json()) as { status?: string };
          return data.status;
        },
        { timeout: 35_000, intervals: [1500, 2000] },
      )
      .toBe("error");
    await page.reload();
    await expect(page.getByTestId("source-error-banner")).toContainText(
      /Codeforces isn't answering\. Showing data from \d{2}:\d{2}\. Retrying\./,
    );

    // Restore fixture server and verify browser offline mode also shows stale data + banner
    await fetch(`${CF_FIXTURE_BASE}/__control/outage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ down: false }),
    });
    await context.setOffline(true);
    await expect(page.getByTestId("source-error-banner")).toBeVisible();
    await context.setOffline(false);

    // 11. Authorized cron job endpoint works
    const cronResp = await page.request.get("/api/cron/cf-sync", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(cronResp.status()).toBe(200);
    const cronBody = (await cronResp.json()) as { ok: boolean };
    expect(cronBody.ok).toBe(true);
  });
});
