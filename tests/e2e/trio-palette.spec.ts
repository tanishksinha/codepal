import path from "node:path";
import zlib from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Response, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "test-results/screenshots/phase2";
const CF_FIXTURE_BASE = "http://127.0.0.1:54398";
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";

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

test.describe("Phase 2 Daily Trio & Command Palette E2E", () => {
  const admin = createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const redis = new Redis({ url: REDIS_URL, token: REDIS_TOKEN });

  let userId = "";
  const email = `e2e-trio-${String(Date.now())}@cockpit.local`;
  const password = "E2E-Phase2-Password-99!";

  test.beforeAll(async () => {
    await fetch(`${CF_FIXTURE_BASE}/__control/reset`, { method: "POST" });
    await redis.flushdb();

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Trio Coder", user_name: "triocoder" },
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

  test("enforces auth on /api/palette", async ({ request }) => {
    const res = await request.get("/api/palette");
    expect(res.status()).toBe(401);
  });

  test("delivers deterministic Daily Trio, swap-once, tag toggle, manual CSES + sync auto-complete, <100ms command palette, global shortcuts, and axe compliance", async ({
    page,
    context,
  }) => {
    // Sign in seeded user and inject session cookie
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

    // Complete onboarding quickly so Codeforces problemset, submissions, and upsolve items populate
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/onboarding");
    await page.getByLabel("Codeforces handle").fill("e2e_coder");
    await expect(page.getByTestId("cf-handle-preview")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: /Finish & start sync/i }).click();

    await expect(page).toHaveURL(/\/today$/, { timeout: 35_000 });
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

    // -------------------------------------------------------------------------
    // 1. Daily Trio determinism, tags hidden by default, exclusion of solved/queued
    // -------------------------------------------------------------------------
    const warmupCard = page.getByTestId("trio-card-warmup");
    const stretchCard = page.getByTestId("trio-card-stretch");
    const csesCard = page.getByTestId("trio-card-cses");

    await expect(warmupCard).toBeVisible();
    await expect(stretchCard).toBeVisible();
    await expect(csesCard).toBeVisible();

    const warmupIdBefore = await warmupCard.getAttribute("data-problem-id");
    const stretchIdBefore = await stretchCard.getAttribute("data-problem-id");
    const csesIdBefore = await csesCard.getAttribute("data-problem-id");

    expect(warmupIdBefore).toMatch(/^\d+-.+$/);
    expect(stretchIdBefore).toMatch(/^\d+-.+$/);
    expect(csesIdBefore).toBe("cses-1068");
    await expect(csesCard).toContainText("Weird Algorithm");

    // Solved & queued problems from e2e_coder must never appear
    const forbiddenIds = new Set(["2279-A", "2279-B", "2261-A", "2261-B", "2261-D1"]);
    expect(forbiddenIds.has(warmupIdBefore ?? "")).toBe(false);
    expect(forbiddenIds.has(stretchIdBefore ?? "")).toBe(false);

    // Tags hidden by default
    await expect(page.getByTestId("trio-tags-warmup")).toHaveCount(0);
    await expect(page.getByTestId("trio-tags-cses")).toHaveCount(0);

    // Reloading shows the exact same trio, and verify /today initial gzipped JS stays under 200 KB budget
    // while lazy CommandPalette/ShortcutHelpSheet chunks load on idle afterwards.
    const jsBytesByPath = new Map<string, number>();
    let todayHtml = "";
    const onResponse = async (res: Response) => {
      const url = res.url();
      const pathname = new URL(url).pathname;
      if (
        pathname === "/today" &&
        res.status() === 200 &&
        res.headers()["content-type"]?.includes("text/html")
      ) {
        try {
          todayHtml = await res.text();
        } catch {
          // Ignore aborted responses
        }
        return;
      }
      if (
        pathname.startsWith("/_next/static/") &&
        pathname.endsWith(".js") &&
        res.status() === 200
      ) {
        try {
          const buf = await res.body();
          jsBytesByPath.set(pathname, zlib.gzipSync(buf).length);
        } catch {
          // Ignore aborted/redirected responses
        }
      }
    };
    page.on("response", onResponse);
    await page.reload({ waitUntil: "load" });
    await expect(page.getByTestId("daily-trio-panel")).toBeVisible();
    await page.waitForTimeout(1600);
    page.off("response", onResponse);

    // Parse initial <script src="/_next/static/...js"> tags emitted in /today's SSR HTML (excluding noModule polyfills)
    const initialPathSet = new Set<string>();
    for (const match of todayHtml.matchAll(/<script\b([^>]*)src="(\/_next\/static\/[^"]+\.js)"/g)) {
      const attrs = match[1] ?? "";
      const scriptPath = match[2];
      if (!attrs.includes("noModule") && !attrs.includes("nomodule") && scriptPath) {
        initialPathSet.add(scriptPath);
      }
    }

    let initialGzipBytes = 0;
    for (const p of initialPathSet) {
      initialGzipBytes += jsBytesByPath.get(p) ?? 0;
    }
    const afterIdleGzipBytes = [...jsBytesByPath.values()].reduce((acc, n) => acc + n, 0);

    const initialGzipKB = initialGzipBytes / 1024;
    const afterIdleGzipKB = afterIdleGzipBytes / 1024;
    process.stdout.write(
      `[/today JS budget] initial=${initialGzipKB.toFixed(2)} KB gzipped (${String(initialPathSet.size)} initial scripts), after-idle=${afterIdleGzipKB.toFixed(2)} KB gzipped (${String(jsBytesByPath.size)} total chunks)\n`,
    );
    expect(initialGzipKB).toBeGreaterThan(50);
    expect(initialGzipKB).toBeLessThan(200);
    expect(afterIdleGzipKB).toBeGreaterThan(initialGzipKB);

    expect(await page.getByTestId("trio-card-warmup").getAttribute("data-problem-id")).toBe(
      warmupIdBefore,
    );
    expect(await page.getByTestId("trio-card-stretch").getAttribute("data-problem-id")).toBe(
      stretchIdBefore,
    );
    expect(await page.getByTestId("trio-card-cses").getAttribute("data-problem-id")).toBe(
      csesIdBefore,
    );

    // Screenshots of /today with Daily Trio at 1440, 1024, and 390 px + axe check
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-1440.png"), fullPage: true });
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-1024.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-390.png"), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });

    // -------------------------------------------------------------------------
    // 2. Toggle tags visible + persist across reload
    // -------------------------------------------------------------------------
    await page.getByTestId("trio-toggle-tags").click();
    await expect(page.getByTestId("trio-tags-cses")).toContainText("Introductory Problems");
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("trio-tags-cses")).toContainText("Introductory Problems");

    // -------------------------------------------------------------------------
    // 3. Swap Warm-up once; Swap disables and persists across reload
    // -------------------------------------------------------------------------
    await page.getByTestId("trio-swap-warmup").click();
    await expect(page.getByTestId("trio-swap-warmup")).toBeDisabled({ timeout: 10_000 });
    await expect(page.getByTestId("trio-swap-warmup")).toContainText("Swapped");
    const warmupIdAfterSwap = await page
      .getByTestId("trio-card-warmup")
      .getAttribute("data-problem-id");
    expect(warmupIdAfterSwap).not.toBe(warmupIdBefore);

    await page.reload({ waitUntil: "networkidle" });
    expect(await page.getByTestId("trio-card-warmup").getAttribute("data-problem-id")).toBe(
      warmupIdAfterSwap,
    );
    await expect(page.getByTestId("trio-swap-warmup")).toBeDisabled();

    // -------------------------------------------------------------------------
    // 4. Manual CSES tick-off + automatic CF completion on sync -> "Trio done. Streak safe."
    // -------------------------------------------------------------------------
    await page.getByTestId("trio-cses-toggle").click();
    await expect(page.getByTestId("trio-progress-count")).toHaveText("1/3 done");
    await expect(page.getByTestId("trio-cses-toggle")).toBeEnabled();
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("trio-progress-count")).toHaveText("1/3 done");

    const [warmupContestStr, warmupIdx] = (warmupIdAfterSwap ?? "").split("-");
    const [stretchContestStr, stretchIdx] = (stretchIdBefore ?? "").split("-");

    await fetch(`${CF_FIXTURE_BASE}/__control/add-ok`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contestId: Number(warmupContestStr),
        index: warmupIdx,
        name: "Solved Warmup",
      }),
    });
    await fetch(`${CF_FIXTURE_BASE}/__control/add-ok`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contestId: Number(stretchContestStr),
        index: stretchIdx,
        name: "Solved Stretch",
      }),
    });

    await redis.del(`sync:cooldown:${userId}`);
    const beforeTrioSync = (await (await page.request.get("/api/sync")).json()) as {
      lastSyncedAt?: string | null;
    };
    const trioSyncPost = page.waitForResponse(
      (res) =>
        res.url().endsWith("/api/sync") &&
        res.request().method() === "POST" &&
        Boolean(res.request().postData()?.includes('"manual"')),
    );
    await page.getByRole("button", { name: "Sync now" }).click();
    expect((await trioSyncPost).status()).toBe(202);
    await expect
      .poll(
        async () => {
          const res = await page.request.get("/api/sync");
          const data = (await res.json()) as { status?: string; lastSyncedAt?: string | null };
          return (
            data.status === "idle" &&
            data.lastSyncedAt !== null &&
            data.lastSyncedAt !== beforeTrioSync.lastSyncedAt
          );
        },
        { timeout: 30_000, intervals: [1500, 2000] },
      )
      .toBe(true);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("trio-progress-count")).toHaveText("3/3 done");
    await expect(page.getByTestId("trio-complete-banner")).toContainText("Trio done. Streak safe.");

    // -------------------------------------------------------------------------
    // 5. Command Palette (< 100 ms open after idle preload), aliases, navigation, recents
    // -------------------------------------------------------------------------
    // Wait briefly for idle preload of lazy palette chunk & /api/palette prefetch
    await page.waitForTimeout(1500);

    // Measure Ctrl+K open latency inside the browser
    const openLatencyMs = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const t0 = performance.now();
          const observer = new MutationObserver(() => {
            const input = document.querySelector('[data-testid="command-palette-input"]');
            if (input) {
              observer.disconnect();
              resolve(performance.now() - t0);
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
          window.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "k",
              ctrlKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
        }),
    );

    process.stdout.write(`[/today Ctrl+K open latency] ${openLatencyMs.toFixed(2)} ms\n`);
    expect(openLatencyMs).toBeLessThan(100);
    await expect(page.getByTestId("command-palette-dialog")).toBeVisible();
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "palette-1440.png"), fullPage: true });

    // Alias "cf" -> Contests
    await page.getByTestId("command-palette-input").fill("cf");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/contests$/);

    // Global chord g then u -> Upsolve
    await page.keyboard.press("g");
    await page.keyboard.press("u");
    await expect(page).toHaveURL(/\/upsolve$/);
    const searchInput = page.getByTestId("upsolve-search-input");
    await expect(searchInput).toBeVisible();

    // Press "/" -> focuses upsolve page search input; shortcuts MUST do nothing while field has focus
    await page.keyboard.press("/");
    await expect(searchInput).toBeFocused();
    await page.keyboard.type("gt?jk");
    await expect(searchInput).toHaveValue("gt?jk");
    await expect(page).toHaveURL(/\/upsolve$/);
    await expect(page.getByTestId("shortcut-help-dialog")).toHaveCount(0);

    // Clear and blur search input
    await searchInput.fill("");
    await searchInput.evaluate((el) => {
      if (el instanceof HTMLElement) el.blur();
    });

    // Focused row verb action ("snooze") from Command Palette
    const countBeforeSnooze = Number.parseInt(
      (await page.getByTestId("upsolve-count").textContent()) ?? "0",
      10,
    );
    expect(countBeforeSnooze).toBeGreaterThan(0);

    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("command-palette-input")).toBeVisible();
    await page.getByTestId("command-palette-input").fill("snooze");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () =>
        Number.parseInt((await page.getByTestId("upsolve-count").textContent()) ?? "0", 10),
      )
      .toBe(countBeforeSnooze - 1);

    // Navigate to Settings via palette + verify axe
    await page.keyboard.press("Control+k");
    await page.getByTestId("command-palette-input").fill("settings");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/settings$/);
    await expectNoSeriousA11yIssues(page);

    // Rotate calendar token via palette action
    await page.keyboard.press("Control+k");
    await page.getByTestId("command-palette-input").fill("rotate");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Calendar feed token rotated", { exact: true })).toBeVisible({
      timeout: 10_000,
    });

    // Alias "hk" -> Hackathons, chord g then a -> Activity, g then t -> Today
    await page.keyboard.press("Control+k");
    await page.getByTestId("command-palette-input").fill("hk");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/hackathons$/);

    await page.keyboard.press("g");
    await page.keyboard.press("a");
    await expect(page).toHaveURL(/\/activity$/);

    await page.keyboard.press("g");
    await page.keyboard.press("t");
    await expect(page).toHaveURL(/\/today$/);

    // "?" opens Shortcut Help Sheet, passes axe, and Esc closes it
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-help-dialog")).toBeVisible();
    await expect(page.getByTestId("shortcut-help-dialog")).toContainText("Keyboard shortcuts");
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "shortcuts-1440.png"),
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("shortcut-help-dialog")).toHaveCount(0);
  });
});
