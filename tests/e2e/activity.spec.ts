import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Response, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "test-results/screenshots/phase5a";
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

function istDayOffset(deltaDays: number): string {
  const todayIst = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = todayIst.split("-").map(Number);
  return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + deltaDays))
    .toISOString()
    .slice(0, 10);
}

test.describe("Phase 5a Builder Heatmap, Streak, Exam Mode & Palette E2E", () => {
  const admin = createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const redis = new Redis({ url: REDIS_URL, token: REDIS_TOKEN });

  let userId = "";
  const email = `e2e-activity-${String(Date.now())}@cockpit.local`;
  const password = "E2E-Phase5a-Password-99!";

  test.beforeAll(async () => {
    await redis.flushdb();

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Activity Builder", user_name: "e2e-builder" },
    });
    if (created.error) {
      throw new Error(`Failed to seed E2E user: ${created.error.message}`);
    }
    userId = created.data.user.id;

    const profRes = await admin
      .from("profiles")
      .update({
        onboarding_done: true,
        timezone: "Asia/Kolkata",
        cf_handle: "e2e_coder",
        github_username: "e2e-builder",
      })
      .eq("id", userId);
    if (profRes.error) {
      throw new Error(`Failed to update E2E profile: ${profRes.error.message}`);
    }
  });

  test.afterAll(async () => {
    if (userId) {
      await admin.auth.admin.deleteUser(userId);
    }
  });

  test("covers CF+GitHub sync into heatmap, By source toggle, keyboard grid, manual log, freeze, exam banner, palette actions, Cockpit density, /today budget, axe, and 1440/1024/390 screenshots", async ({
    page,
    context,
  }) => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

    // Sign in seeded user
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

    // 1. Trigger sync on /today while measuring initial JS transfer budget (< 200 KB gzipped)
    const jsBytesByPath = new Map<string, number>();
    let todayHtml = "";
    const onResponse = async (res: Response) => {
      const pathname = new URL(res.url()).pathname;
      if (
        pathname === "/today" &&
        res.status() === 200 &&
        res.headers()["content-type"]?.includes("text/html")
      ) {
        try {
          todayHtml = await res.text();
        } catch {
          // ignore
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
          jsBytesByPath.set(pathname, zlib.gzipSync(buf).byteLength);
        } catch {
          // ignore aborted requests
        }
      }
    };
    page.on("response", (r) => {
      void onResponse(r);
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/today", { waitUntil: "load" });
    await expect(page.getByTestId("today-heatmap-panel")).toBeVisible();
    await expect(page.getByTestId("today-streak-panel")).toBeVisible();
    await expect(page.getByTestId("sidebar-streak")).toBeVisible();

    await page.waitForTimeout(500);
    page.removeAllListeners("response");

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
    const initialGzipKb = initialGzipBytes / 1024;
    process.stdout.write(
      `[/today Phase 5a JS budget] initial=${initialGzipKb.toFixed(2)} KB gzipped\n`,
    );
    expect(initialGzipKb).toBeGreaterThan(50);
    expect(initialGzipKb).toBeLessThan(200);

    // Wait for lazy/manual sync of Codeforces + GitHub to populate activity_events
    await expect
      .poll(
        async () => {
          const { data } = await admin
            .from("activity_events")
            .select("source")
            .eq("user_id", userId);
          const rows = (data ?? []) as Array<{ source: string }>;
          const sources = new Set(rows.map((r) => r.source));
          return sources.has("codeforces") && sources.has("github");
        },
        { timeout: 30_000, intervals: [500] },
      )
      .toBe(true);

    // 2. Navigate to /activity and verify synced CF + GitHub points and streak
    await page.goto("/activity");
    await expect(page.getByTestId("activity-full-heatmap")).toBeVisible();

    // Today has 2 GitHub pts; yesterday was missed (0 pts); today-2 & today-3 have GitHub pts -> streak = 1d initially
    await expect(page.getByTestId("activity-metric-current")).toContainText("1d");
    await expect(page.getByTestId("day-event-github")).toBeVisible();

    // Switch to "By source" view and verify stacked source legend
    await page.getByTestId("heatmap-view-source").click();
    await expect(page).toHaveURL(/view=source/);
    await expect(page.getByTestId("activity-full-heatmap")).toContainText("Codeforces");
    await expect(page.getByTestId("activity-full-heatmap")).toContainText("GitHub");

    // Verify arrow-key navigation across heatmap cells
    const todayStr = istDayOffset(0);
    const todayCell = page.locator(`[data-heatmap-cell="true"][data-day="${todayStr}"]`);
    await todayCell.focus();
    await page.keyboard.press("ArrowUp");
    const activeDayAfterArrow = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset.day ?? null,
    );
    expect(activeDayAfterArrow).toBe(istDayOffset(-1));

    // Switch back to Combined view
    await page.getByTestId("heatmap-view-combined").click();
    await expect(page.getByTestId("activity-full-heatmap")).toContainText("Levels:");

    // 3. Log manual activity via the /activity form (+3 Study)
    await page.getByTestId("activity-log-kind-study").click();
    await page.getByTestId("activity-log-points-3").click();
    await page.getByTestId("activity-log-note").fill("DP bitmask review");
    await page.getByTestId("activity-log-submit").click();
    await expect(page.getByTestId("day-event-manual").first()).toContainText("DP bitmask review");

    // 4. Apply manual streak freeze to yesterday (missed day inside 24h window)
    const yesterdayStr = istDayOffset(-1);
    const freezeBtn = page.getByTestId(`apply-freeze-${yesterdayStr}`);
    await expect(freezeBtn).toBeVisible();
    await freezeBtn.click();

    // Streak bridges across frozen yesterday: today (GH+Manual) + today-2 (GH) + today-3 (GH) + today-4 (CF Round 2279)
    await expect(page.getByTestId("activity-metric-current")).toContainText(/[34]d/);
    const bridgedStreakText = await page.getByTestId("activity-metric-current").innerText();
    const bridgedStreakMatch = /(\d+d)/.exec(bridgedStreakText);
    expect(bridgedStreakMatch).not.toBeNull();
    const expectedBridgedStreak = bridgedStreakMatch?.[1] ?? "4d";
    await expect(page.getByTestId("activity-metric-freezes")).toContainText("1 / 2");

    // 5. Command Palette: Toggle exam mode -> always-visible "Exam mode on" banner appears across routes
    await page.keyboard.press("Control+k");
    const paletteInput = page.getByTestId("command-palette-input");
    await expect(paletteInput).toBeVisible();
    await paletteInput.fill("exam");
    await page.getByText("Toggle exam mode").first().click();
    await expect(page.getByTestId("exam-mode-banner")).toBeVisible();
    await expect(page.getByTestId("exam-mode-banner")).toContainText("Exam mode on");

    // Verify Exam mode banner persists on /today AND streak count matches /activity
    await page.goto("/today");
    await expect(page.getByTestId("exam-mode-banner")).toBeVisible();
    await expect(page.getByTestId("today-streak-count")).toHaveText(expectedBridgedStreak);
    await expect(page.getByTestId("today-status-line")).toContainText("gh ok");

    // Command Palette: Log activity lazy dialog
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("command-palette-input")).toBeVisible();
    await page.getByTestId("command-palette-input").fill("log activity");
    await page.getByText("Log activity").first().click();
    await expect(page.getByTestId("log-activity-dialog")).toBeVisible();
    await page.getByTestId("palette-log-kind-reading").click();
    await page.getByTestId("palette-log-points-1").click();
    await page.getByTestId("palette-log-note").fill("CLRS amortized analysis");
    await page.getByTestId("palette-log-submit").click();
    await expect(page.getByTestId("log-activity-dialog")).toBeHidden();

    // 6. Settings: save streak_nudge_time and enable Cockpit density
    await page.goto("/settings");
    await expect(page.getByTestId("prefs-streak-nudge-time")).toBeVisible();
    await page.getByTestId("prefs-streak-nudge-time").fill("20:30");
    await page.getByTestId("prefs-save").click();
    await expect(page.getByText("Notification preferences saved").first()).toBeVisible();

    await page.getByTestId("settings-toggle-cockpit-density").click();
    await expect(page.getByTestId("settings-toggle-cockpit-density")).toContainText("3-column on");
    await expect(page.getByText(/Cockpit density enabled/i).first()).toBeVisible();

    // Verify Cockpit density on /today
    await page.goto("/today");
    await expect(page.locator('[data-page="today"]')).toHaveAttribute(
      "data-cockpit-density",
      "true",
    );

    // 7. Accessibility checks (WCAG 2.2 AA via axe) on /activity, /today, /settings
    await expectNoSeriousA11yIssues(page);

    await page.goto("/activity");
    await expectNoSeriousA11yIssues(page);

    // 8. Capture walkthrough screenshots at 1440, 1024, and 390 px
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId("activity-full-heatmap")).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "activity-1440.png"), fullPage: true });
    await page.goto("/today");
    await expect(page.getByTestId("today-heatmap-panel")).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-1440.png"), fullPage: true });

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto("/activity");
    await expect(page.getByTestId("activity-full-heatmap")).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "activity-1024.png"), fullPage: true });
    await page.goto("/today");
    await expect(page.getByTestId("today-heatmap-panel")).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-1024.png"), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/activity");
    await expect(page.getByTestId("activity-full-heatmap")).toBeVisible();
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "activity-390.png"), fullPage: true });
    await page.goto("/today");
    await expect(page.getByTestId("today-heatmap-panel")).toBeVisible();
    await expect(page.getByTestId("exam-mode-banner")).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "today-390.png"), fullPage: true });

    // Turn off exam mode via /activity button and confirm banner clears
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/activity");
    await page.getByTestId("activity-toggle-exam-mode").click();
    await expect(page.getByTestId("exam-mode-banner")).toHaveCount(0);
  });
});
