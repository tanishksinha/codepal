import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "test-results/screenshots/phase5b";
const CAPTURE_README = process.env.CAPTURE_README_SCREENSHOTS === "1";
const README_SCREENSHOT_DIR = "docs/screenshots";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";

const BREAKPOINTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1366, height: 860 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const;

const APP_PAGES = [
  { route: "/today", slug: "today", marker: '[data-page="today"]' },
  { route: "/contests", slug: "contests", marker: '[data-page="contests"]' },
  { route: "/upsolve", slug: "upsolve", marker: '[data-page="upsolve"]' },
  { route: "/hackathons", slug: "hackathons", marker: '[data-page="hackathons"]' },
  { route: "/activity", slug: "activity", marker: '[data-page="activity"]' },
  { route: "/settings", slug: "settings", marker: '[data-page="settings"]' },
] as const;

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

async function expectNoSeriousA11yIssues(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(
    seriousOrCritical,
    `Axe violations on ${label}: ${JSON.stringify(
      seriousOrCritical.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
    )}`,
  ).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${label}: scrollWidth=${String(metrics.scrollWidth)} > clientWidth=${String(metrics.clientWidth)}`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

test.describe("Phase 5b Responsive Sweep (6 breakpoints), PWA, Export & Account Deletion E2E", () => {
  const admin = createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const redis = new Redis({ url: REDIS_URL, token: REDIS_TOKEN });

  let userId = "";
  const suffix = String(Date.now());
  const email = `e2e-polish-${suffix}@cockpit.local`;
  const password = "E2E-Phase5b-Password-99!";
  const secretIcsToken = `e2e-phase5b-secret-ics-token-00000000-${suffix}`;

  test.beforeAll(async () => {
    await redis.flushdb();

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Demo Builder", user_name: "demo-builder" },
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
        github_username: "demo-builder",
      })
      .eq("id", userId);
    if (profRes.error) {
      throw new Error(`Failed to update E2E profile: ${profRes.error.message}`);
    }

    // Seed ICS token & masked notification channel to validate export redaction
    await admin.from("ics_tokens").upsert({ user_id: userId, token: secretIcsToken });
    await admin.from("notification_channels").insert({
      user_id: userId,
      type: "discord",
      config: { v: 1, kid: "k1", iv: "iv", ct: "secret-e2e-webhook-ct", tag: "tag" },
      hint: "discord …/4242",
      verified_at: new Date().toISOString(),
      enabled: true,
    });

    // Seed realistic hackathon cards + deadlines so /hackathons and /today look rich
    const card1 = await admin
      .from("hackathon_cards")
      .insert({
        user_id: userId,
        source: "manual",
        title: "BuildForge Global AI Hack",
        status: "building",
        position: "a0",
        mode: "online",
        prize_text: "$10,000",
        url: "https://example.com/buildforge",
      })
      .select("id")
      .single();
    if (card1.data) {
      await admin.from("card_deadlines").insert({
        card_id: card1.data.id,
        kind: "final",
        label: "Final submission",
        due_at: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString(),
      });
    }

    const card2 = await admin
      .from("hackathon_cards")
      .insert({
        user_id: userId,
        source: "manual",
        title: "Campus Systems Sprint",
        status: "registered",
        position: "a0",
        mode: "hybrid",
        location: "Bengaluru",
        prize_text: "₹75,000",
      })
      .select("id")
      .single();
    if (card2.data) {
      await admin.from("card_deadlines").insert({
        card_id: card2.data.id,
        kind: "registration",
        label: "Team lock",
        due_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    }

    await admin.from("hackathon_cards").insert({
      user_id: userId,
      source: "manual",
      title: "Open Source Autumn Jam",
      status: "saved",
      position: "a0",
      mode: "online",
    });

    // Seed today's Daily Trio so the /today screenshot demonstrates all 3 slots
    const todayIst = istDayOffset(0);
    const trioSeed = await admin.from("daily_trio").upsert(
      [
        {
          user_id: userId,
          day: todayIst,
          slot: "warmup",
          problem_ref: {
            kind: "codeforces",
            contestId: 1985,
            index: "F",
            name: "Final Boss",
            rating: 1500,
            tags: ["binary search", "math"],
          },
          completed_at: new Date().toISOString(),
        },
        {
          user_id: userId,
          day: todayIst,
          slot: "stretch",
          problem_ref: {
            kind: "codeforces",
            contestId: 1996,
            index: "E",
            name: "Decode",
            rating: 1700,
            tags: ["combinatorics", "dp"],
          },
        },
        {
          user_id: userId,
          day: todayIst,
          slot: "cses",
          problem_ref: {
            kind: "cses",
            taskId: 1635,
            title: "Coin Combinations I",
            category: "Dynamic Programming",
            sortOrder: 42,
          },
        },
      ],
      { onConflict: "user_id,day,slot" },
    );
    if (trioSeed.error) {
      throw new Error(`Failed to seed daily_trio: ${trioSeed.error.message}`);
    }

    // Seed realistic multi-source activity over recent months for the heatmap & streak
    const activityRows: Array<{
      user_id: string;
      source: string;
      day: string;
      points: number;
      kind: string;
      ref: string;
      meta?: Record<string, unknown>;
    }> = [];
    for (let d = -150; d <= 0; d += 1) {
      const day = istDayOffset(d);
      const hash = Math.abs(d * 37 + 13) % 11;
      if (d < -13 && hash < 3) continue; // realistic rest days in older months
      if (hash % 2 === 0 || d >= -13) {
        const pts = (hash % 4) + 1;
        activityRows.push({
          user_id: userId,
          source: "github",
          day,
          points: pts,
          kind: "github_day",
          ref: `gh:demo:${day}`,
          meta: { count: pts * 2 },
        });
      }
      if (hash >= 4 || d >= -10) {
        const isContest = hash >= 8;
        activityRows.push({
          user_id: userId,
          source: "codeforces",
          day,
          points: isContest ? 6 : 2,
          kind: isContest ? "cf_contest" : "cf_ac",
          ref: `cf:demo:${String(d)}`,
          meta: isContest
            ? { contestName: "Codeforces Round 1133 (Div. 2)" }
            : { problemName: "Final Boss", rating: 1500 },
        });
      }
      if (hash === 7 || d === 0) {
        activityRows.push({
          user_id: userId,
          source: "manual",
          day,
          points: 2,
          kind: "project",
          ref: `manual:project:${String(d)}`,
          meta: { note: "Shipped parser benchmarks" },
        });
      }
    }
    // Guarantee unbroken 14-day streak up to today
    for (let d = -13; d <= 0; d += 1) {
      const day = istDayOffset(d);
      activityRows.push({
        user_id: userId,
        source: "manual",
        day,
        points: 2,
        kind: "study",
        ref: `manual:streak:${String(d)}`,
        meta: { note: "DP & graph problem review" },
      });
    }
    const actRes = await admin.from("activity_events").upsert(activityRows, {
      onConflict: "user_id,source,ref",
      ignoreDuplicates: true,
    });
    if (actRes.error) {
      throw new Error(`Failed to seed activity_events: ${actRes.error.message}`);
    }
  });

  test.afterAll(async () => {
    if (userId) {
      await admin.auth.admin.deleteUser(userId);
    }
  });

  test("verifies PWA manifest/icons, 6-breakpoint layout & axe across all pages, data export, and account deletion", async ({
    page,
    context,
    request,
  }) => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    if (CAPTURE_README) {
      fs.mkdirSync(README_SCREENSHOT_DIR, { recursive: true });
    }

    // 1. Unauthenticated export must return 401
    const unauthExport = await request.get("/api/export");
    expect(unauthExport.status()).toBe(401);

    // 2. PWA manifest & icons must serve cleanly
    const manifestRes = await request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifestJson = (await manifestRes.json()) as {
      short_name: string;
      start_url: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    expect(manifestJson.short_name).toBe("Cockpit");
    expect(manifestJson.start_url).toBe("/today");
    expect(manifestJson.icons.length).toBeGreaterThanOrEqual(3);
    for (const icon of manifestJson.icons) {
      const iconRes = await request.get(icon.src);
      expect(iconRes.status(), `PWA icon ${icon.src} should return 200`).toBe(200);
      expect(iconRes.headers()["content-type"]).toContain("image/png");
    }
    const appleRes = await request.get("/icons/apple-touch-icon.png");
    expect(appleRes.status()).toBe(200);

    // 3. Sign in seeded user
    const anonClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await anonClient.auth.signInWithPassword({ email, password });
    expect(signIn.error).toBeNull();
    const session = signIn.data.session;
    expect(session).not.toBeNull();

    const encodedSession = `base64-${encodeBase64Url(JSON.stringify(session))}`;
    await context.addCookies([
      {
        name: "sb-127-auth-token",
        value: encodedSession,
        domain: "localhost",
        path: "/",
        httpOnly: false,
        sameSite: "Lax",
      },
    ]);

    // Trigger CF+GitHub sync so /contests, /upsolve, and /today have live fixture contests & upsolve items
    const syncRes = await page.request.post("/api/sync", {
      headers: { origin: "http://localhost:3001" },
      data: { scope: "manual" },
    });
    expect([200, 202]).toContain(syncRes.status());
    await expect
      .poll(
        async () => {
          const statusRes = await page.request.get("/api/sync");
          const body = (await statusRes.json()) as {
            status?: string;
            lastSuccessAt?: string | null;
          };
          return body.status === "idle" && Boolean(body.lastSuccessAt);
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // 4. Sweep every signed-in page across all 6 SPEC §13 breakpoints
    for (const pg of APP_PAGES) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(pg.route, { waitUntil: "networkidle" });
      await expect(page.locator(pg.marker)).toBeVisible({ timeout: 15_000 });

      // Full WCAG 2.2 AA axe audit at desktop (1440)
      await expectNoSeriousA11yIssues(page, `${pg.route} @1440`);

      // Capture README screenshots from the seeded demo user (1440x900)
      if (
        CAPTURE_README &&
        (pg.slug === "today" ||
          pg.slug === "upsolve" ||
          pg.slug === "hackathons" ||
          pg.slug === "activity")
      ) {
        await page.screenshot({
          path: path.join(README_SCREENSHOT_DIR, `${pg.slug}.png`),
          fullPage: false,
        });
      }

      // Walkthrough screenshots at 1440 for /today and /settings
      if (pg.slug === "today" || pg.slug === "settings") {
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${pg.slug}-1440.png`),
          fullPage: true,
        });
      }

      for (const bp of BREAKPOINTS) {
        await page.setViewportSize(bp);
        await page.waitForTimeout(100);
        await expectNoHorizontalOverflow(page, `${pg.route} @${String(bp.width)}px`);

        if (bp.width === 390) {
          // Verify WCAG 2.2 AA axe at mobile 390px
          await expectNoSeriousA11yIssues(page, `${pg.route} @390`);

          // Verify mobile bottom nav touch targets >= 44px on /today
          if (pg.slug === "today") {
            const navTargets = await page.evaluate(() => {
              const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
              if (!nav) return [];
              return Array.from(nav.querySelectorAll("a")).map((el) => {
                const r = el.getBoundingClientRect();
                return { text: el.textContent.trim(), w: r.width, h: r.height };
              });
            });
            expect(navTargets.length).toBeGreaterThanOrEqual(5);
            for (const t of navTargets) {
              expect(t.w, `Mobile nav "${t.text}" width >= 44px`).toBeGreaterThanOrEqual(44);
              expect(t.h, `Mobile nav "${t.text}" height >= 44px`).toBeGreaterThanOrEqual(44);
            }
          }
        }

        if (
          (bp.width === 1024 || bp.width === 390) &&
          (pg.slug === "today" || pg.slug === "settings")
        ) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `${pg.slug}-${String(bp.width)}.png`),
            fullPage: true,
          });
        }
      }
    }

    // 5. Verify authenticated GET /api/export (all 18 tables, masked hints, no raw secrets)
    const exportRes = await page.request.get("/api/export");
    expect(exportRes.status()).toBe(200);
    expect(exportRes.headers()["content-disposition"]).toMatch(
      /^attachment; filename="cockpit-export-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(exportRes.headers()["cache-control"]).toContain("no-store");

    const exportText = await exportRes.text();
    expect(exportText).not.toContain(secretIcsToken);
    expect(exportText).not.toContain("secret-e2e-webhook-ct");
    expect(exportText).toContain("discord …/4242");

    const exportJson = JSON.parse(exportText) as {
      schemaVersion: number;
      user: { id: string; email: string };
      data: Record<string, unknown[]>;
    };
    expect(exportJson.schemaVersion).toBe(1);
    expect(exportJson.user.id).toBe(userId);
    expect(Object.keys(exportJson.data).length).toBe(18);
    expect(exportJson.data.hackathon_cards?.length).toBeGreaterThanOrEqual(3);
    expect(exportJson.data.activity_events?.length).toBeGreaterThan(0);

    // 6. Verify Command Palette has "Export my data" action
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/today", { waitUntil: "networkidle" });
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("command-palette-dialog")).toBeVisible();
    await page.getByTestId("command-palette-input").fill("export");
    await expect(page.getByText("Export my data")).toBeVisible();
    await page.keyboard.press("Escape");

    // 7. Verify Settings Danger Zone Account Deletion end-to-end
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-export-data")).toBeVisible();
    await page.getByTestId("settings-delete-account-trigger").click();
    await expect(page.getByTestId("settings-delete-account-form")).toBeVisible();

    // Wrong confirmation is rejected
    await page.getByTestId("settings-delete-confirm-input").fill("WRONG");
    await page.getByTestId("settings-delete-confirm-submit").click();
    await expect(page.getByText("Could not delete account", { exact: true }).first()).toBeVisible({
      timeout: 10_000,
    });

    // Exact "DELETE" confirmation deletes the account and redirects to /
    await page.getByTestId("settings-delete-confirm-input").fill("DELETE");
    await page.getByTestId("settings-delete-confirm-submit").click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 15_000 });

    // Account is gone: visiting /today redirects to /
    await page.goto("/today");
    await page.waitForURL((url) => url.pathname === "/", { timeout: 15_000 });

    userId = "";
  });
});
