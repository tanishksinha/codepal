import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Response, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "test-results/screenshots/phase4";
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";
const CRON_SECRET = process.env.LOCAL_CRON_SECRET ?? "local-e2e-cron-secret-32-chars-min";

const ctftimeFixture = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "tests/fixtures/ctftime/events.json"), "utf8"),
) as Array<{
  id: number;
  title: string;
  url: string;
  ctftime_url: string;
  start: string;
  finish: string;
  onsite: boolean;
  location: string;
  restrictions: string;
  prizes: string;
}>;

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

function toLocalDatetimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

function formatIcsUtcPrefix(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    "T" +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes())
  );
}

test.describe("Phase 4 Hackathon & Opportunity Tracker E2E", () => {
  const admin = createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const redis = new Redis({ url: REDIS_URL, token: REDIS_TOKEN });

  let userId = "";
  let icsToken = "";
  const seededOppIds: string[] = [];
  const email = `e2e-hackathons-${String(Date.now())}@cockpit.local`;
  const password = "E2E-Phase4-Password-99!";

  test.beforeAll(async () => {
    await redis.flushdb();

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Hackathon Builder", user_name: "hackbuilder" },
    });
    if (created.error) {
      throw new Error(`Failed to seed E2E user: ${created.error.message}`);
    }
    userId = created.data.user.id;

    await admin
      .from("profiles")
      .update({ onboarding_done: true, timezone: "Asia/Kolkata" })
      .eq("id", userId);

    // Seed personal ICS token
    icsToken = crypto.randomBytes(24).toString("base64url");
    await admin.from("ics_tokens").upsert({ user_id: userId, token: icsToken });

    // Seed a verified notification channel (Discord) for deadline outbox verification
    await admin.from("notification_channels").insert({
      user_id: userId,
      type: "discord",
      config: { v: 1, kid: "k1", iv: "e2e", ct: "e2e", tag: "e2e" },
      hint: "discord …/e2e",
      verified_at: new Date().toISOString(),
      enabled: true,
    });

    await admin.from("notification_prefs").upsert({
      user_id: userId,
      contest_reminders_enabled: true,
      contest_minutes_before: [1440, 60, 10],
      deadline_reminders_enabled: true,
      deadline_hours_before: [72, 24, 6],
    });

    // Seed real CTFtime fixture events into shared opportunities table + 6h Redis freshness key
    const nowIso = new Date().toISOString();
    const futureBase = Date.now() + 3 * 86_400_000;
    const rows = ctftimeFixture.slice(0, 3).map((e, idx) => ({
      source: "ctftime",
      external_id: `e2e-${String(e.id)}`,
      title: e.title,
      url: e.url || e.ctftime_url,
      source_url: e.ctftime_url,
      mode: e.onsite ? "offline" : "online",
      location: e.location || null,
      prize_text: e.prizes
        ? e.prizes
            .replace(/<[^>]*>/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 200)
        : null,
      eligibility: e.restrictions || null,
      starts_at: new Date(futureBase + idx * 86_400_000).toISOString(),
      ends_at: new Date(futureBase + (idx + 2) * 86_400_000).toISOString(),
      registration_deadline: null,
      fetched_at: nowIso,
    }));

    const { data: oppData, error: oppErr } = await admin
      .from("opportunities")
      .upsert(rows, { onConflict: "source,external_id" })
      .select("id");
    if (oppErr) throw new Error(`Failed seeding opportunities: ${oppErr.message}`);
    for (const r of oppData as Array<{ id: string }>) {
      seededOppIds.push(r.id);
    }
    await redis.set("opportunities:ctftime:fetchedAt", nowIso, { ex: 21_600 });
  });

  test.afterAll(async () => {
    if (seededOppIds.length > 0) {
      await admin.from("opportunities").delete().in("id", seededOppIds);
    }
    if (userId) {
      await admin.auth.admin.deleteUser(userId);
    }
  });

  test("enforces auth on /api/unfurl", async ({ request }) => {
    const res = await request.post("/api/unfurl", {
      data: { url: "https://unstop.com/hackathons/test" },
    });
    expect(res.status()).toBe(401);
  });

  test("covers SSRF rejection, Add by link, mouse & keyboard DnD across 4 columns, list/archive/drawer/Markdown/Vault/Discover, ICS+reminders regen, Today Up next, axe, and 1440/1024/390 screenshots", async ({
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

    // -------------------------------------------------------------------------
    // 1. Live SSRF rejection on real production /api/unfurl (zero overrides)
    // -------------------------------------------------------------------------
    const ssrfTargets = [
      "http://127.0.0.1/",
      "http://10.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://localhost/",
      "http://example.com:8080/",
    ];
    for (const targetUrl of ssrfTargets) {
      const res = await context.request.post("/api/unfurl", {
        data: { url: targetUrl },
      });
      expect(res.status(), `expected ${targetUrl} to be blocked`).toBe(422);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe("ssrf_blocked");
    }

    // -------------------------------------------------------------------------
    // 2. Add by link flow (mocked browser /api/unfurl response for Unstop URL)
    // -------------------------------------------------------------------------
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/hackathons", { waitUntil: "networkidle" });

    await page.route("**/api/unfurl", async (route) => {
      const reqBody = route.request().postDataJSON() as { url?: string };
      if (reqBody.url?.includes("unstop.com")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            url: reqBody.url,
            finalUrl: "https://unstop.com/hackathons/cockpit-cup-2026",
            title: "Cockpit Cup 2026",
            description: "36-hour national systems & AI hackathon.",
            image: "https://unstop.com/og-banner.png",
            siteName: "Unstop",
            sourceLabel: "Unstop",
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.getByTestId("add-by-link-btn").click();
    await page
      .getByTestId("add-link-url-input")
      .fill("https://unstop.com/hackathons/cockpit-cup-2026");
    await page.getByTestId("add-link-unfurl-btn").click();

    await expect(page.getByTestId("add-link-preview")).toBeVisible();
    await expect(page.getByTestId("add-link-preview")).toContainText("Cockpit Cup 2026");
    // UI must NEVER render third-party <img> tags from unfurl
    await expect(page.getByTestId("add-link-preview").locator("img")).toHaveCount(0);

    // Enter a deadline 20 hours from now (urgent red state with icon + words)
    const initialDue = new Date(Date.now() + 20 * 3_600_000);
    initialDue.setSeconds(0, 0);
    await page.getByTestId("new-card-add-deadline-btn").click();
    await page.getByTestId("new-card-deadline-input-0").fill(toLocalDatetimeInput(initialDue));
    await page.getByTestId("new-card-submit-btn").click();

    // Verify card renders in Saved column with Unstop badge and urgent countdown chip
    const savedCol = page.getByTestId("board-column-saved");
    await expect(savedCol).toContainText("Cockpit Cup 2026");
    await expect(savedCol).toContainText("Unstop");
    await expect(savedCol).toContainText("0/6");

    const cardEl = savedCol.locator("article", { hasText: "Cockpit Cup 2026" });
    const cardTestId = await cardEl.getAttribute("data-testid");
    expect(cardTestId).toBeTruthy();
    const cardId = (cardTestId ?? "").replace("hackathon-card-", "");
    const urgentChip = cardEl.locator('[data-deadline-urgency="urgent"]');
    await expect(urgentChip).toBeVisible();
    await expect(urgentChip).toContainText(/Due in \d+h/i);
    await expect(urgentChip.locator("svg")).toHaveCount(1);

    // -------------------------------------------------------------------------
    // 3. Mouse drag through all four columns: Saved -> Registered -> Building -> Submitted
    // -------------------------------------------------------------------------
    async function mouseDragCardToColumn(targetCol: "registered" | "building" | "submitted") {
      const handle = page.getByTestId(`drag-handle-${cardId}`);
      const target = page.getByTestId(`board-column-${targetCol}`);
      const hBox = await handle.boundingBox();
      const tBox = await target.boundingBox();
      expect(hBox).not.toBeNull();
      expect(tBox).not.toBeNull();
      if (!hBox || !tBox) return;

      const moveResponse = page.waitForResponse(
        (res) =>
          res.request().method() === "POST" &&
          new URL(res.url()).pathname === "/hackathons" &&
          res.status() === 200,
      );

      await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(hBox.x + hBox.width / 2 + 12, hBox.y + hBox.height / 2, { steps: 3 });
      await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + 80, { steps: 10 });
      await page.mouse.up();

      await expect(page.getByTestId(`board-column-${targetCol}`)).toContainText(
        "Cockpit Cup 2026",
        { timeout: 10_000 },
      );
      await moveResponse;
    }

    await mouseDragCardToColumn("registered");
    await mouseDragCardToColumn("building");
    await mouseDragCardToColumn("submitted");

    // Reload to confirm persisted status & fractional index
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("board-column-submitted")).toContainText("Cockpit Cup 2026");

    // -------------------------------------------------------------------------
    // 4. Keyboard drag across all four columns: Submitted -> Saved -> Submitted
    // -------------------------------------------------------------------------
    const dragHandle = page.getByTestId(`drag-handle-${cardId}`);
    await dragHandle.focus();
    await page.keyboard.press("Space");
    // Verify screen-reader pickup/drag announcement and allow KeyboardSensor's setTimeout attach
    await expect(
      page.locator('[role="status"]').filter({ hasText: /Cockpit Cup 2026/i }),
    ).toBeAttached();
    await page.waitForTimeout(60);
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("board-column-building")).toContainText("Cockpit Cup 2026");
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("board-column-registered")).toContainText("Cockpit Cup 2026");
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("board-column-saved")).toContainText("Cockpit Cup 2026");
    const dropSavedResponse = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        new URL(res.url()).pathname === "/hackathons" &&
        res.status() === 200,
    );
    await page.keyboard.press("Space");
    await expect(page.getByTestId(`hackathon-card-${cardId}`)).toHaveAttribute(
      "data-card-status",
      "saved",
    );
    await dropSavedResponse;
    await page.waitForTimeout(150);

    // Move back forward across all 4 columns by keyboard
    await page.getByTestId(`drag-handle-${cardId}`).focus();
    await page.keyboard.press("Space");
    await expect(
      page.locator('[role="status"]').filter({ hasText: /Cockpit Cup 2026/i }),
    ).toBeAttached();
    await page.waitForTimeout(60);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("board-column-registered")).toContainText("Cockpit Cup 2026");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("board-column-building")).toContainText("Cockpit Cup 2026");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("board-column-submitted")).toContainText("Cockpit Cup 2026");
    const dropSubmittedResponse = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        new URL(res.url()).pathname === "/hackathons" &&
        res.status() === 200,
    );
    await page.keyboard.press("Space");
    await expect(page.getByTestId(`hackathon-card-${cardId}`)).toHaveAttribute(
      "data-card-status",
      "submitted",
    );
    await dropSubmittedResponse;

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("board-column-submitted")).toContainText("Cockpit Cup 2026");

    // -------------------------------------------------------------------------
    // 5. Template Vault + Card Drawer (Markdown preview rel, checklist, template, deadline edit)
    // -------------------------------------------------------------------------
    await page.getByTestId("tab-vault").click();
    await page.getByTestId("vault-name-input").fill("Nextjs Starter");
    await page.getByTestId("vault-url-input").fill("https://gitlab.com/bad/repo");
    await page.getByTestId("vault-submit-btn").click();
    await expect(page.getByTestId("vault-form-error")).toContainText("github.com");

    await page.getByTestId("vault-url-input").fill("https://github.com/tanishk/cockpit-starter");
    await page.getByTestId("vault-stack-input").fill("nextjs, tailwind, supabase");
    await page.getByTestId("vault-submit-btn").click();
    await expect(page.getByTestId("vault-list")).toContainText("Nextjs Starter");
    await expect(page.getByTestId("vault-list")).toContainText(
      "gh repo create nextjs-starter --template tanishk/cockpit-starter --private --clone",
    );

    // Back to Board, open List view briefly, then back to Board
    await page.getByTestId("tab-board").click();
    await page.getByTestId("view-toggle-list").click();
    await expect(page.getByTestId("hackathon-list-view")).toContainText("Cockpit Cup 2026");
    await page.getByTestId("view-toggle-board").click();

    // Open Card Drawer
    await page.getByTestId(`open-card-${cardId}`).click();
    await expect(page.getByTestId("card-drawer")).toBeVisible();

    // Markdown preview with external link rel="noopener noreferrer nofollow" & XSS inertness
    await page
      .getByTestId("drawer-notes-input")
      .fill("# Pitch\nSee [Reference](https://example.org/docs) <script>window.__xss=1</script>");
    await page.getByTestId("drawer-notes-preview-tab").click();
    const previewLink = page.getByTestId("drawer-notes-preview").locator("a");
    await expect(previewLink).toHaveAttribute("rel", "noopener noreferrer nofollow");
    await expect(page.getByTestId("drawer-notes-preview").locator("script")).toHaveCount(0);

    // Attach starter template & verify /generate link + gh CLI command
    const tplSelect = page.getByTestId("drawer-attach-template-select");
    const firstOptVal = await tplSelect.locator("option").nth(1).getAttribute("value");
    expect(firstOptVal).toBeTruthy();
    await tplSelect.selectOption(firstOptVal ?? "");
    const useTplLink = page.getByTestId(`use-template-link-${firstOptVal ?? ""}`);
    await expect(useTplLink).toHaveAttribute(
      "href",
      "https://github.com/tanishk/cockpit-starter/generate",
    );
    await expect(page.getByTestId(`gh-cmd-preview-${firstOptVal ?? ""}`)).toContainText(
      "gh repo create cockpit-cup-2026 --template tanishk/cockpit-starter --private --clone",
    );

    // -------------------------------------------------------------------------
    // 6. Deadline change updates /api/ics/[token] (stable UID) & regenerates reminders (0 dupes)
    // -------------------------------------------------------------------------
    const { data: dlRows } = await admin
      .from("card_deadlines")
      .select("id, due_at")
      .eq("card_id", cardId);
    const typedDlRows = (dlRows ?? []) as Array<{ id: string; due_at: string }>;
    expect(typedDlRows.length).toBe(1);
    const deadlineId = typedDlRows[0]?.id ?? "";
    expect(deadlineId).toBeTruthy();

    const feedBeforeRes = await context.request.get(`/api/ics/${icsToken}.ics`);
    expect(feedBeforeRes.status()).toBe(200);
    const feedBefore = await feedBeforeRes.text();
    expect(feedBefore).toContain(`UID:hk-deadline-${deadlineId}@cockpit`);
    expect(feedBefore).toContain(`DTSTART:${formatIcsUtcPrefix(initialDue)}`);

    const { data: outboxBefore } = await admin
      .from("notification_outbox")
      .select("id, dedupe_key, send_at, status")
      .eq("user_id", userId)
      .eq("kind", "deadline")
      .eq("status", "pending");
    // 20h ahead -> 6h offset is pending (72h and 24h already in the past)
    expect((outboxBefore ?? []).length).toBe(1);

    // Edit deadline to 50 hours from now (so 24h and 6h offsets are pending!)
    const updatedDue = new Date(Date.now() + 50 * 3_600_000);
    updatedDue.setSeconds(0, 0);
    await page.getByTestId(`edit-deadline-btn-${deadlineId}`).click();
    await page.getByTestId("edit-deadline-due-input").fill(toLocalDatetimeInput(updatedDue));
    await page.getByTestId("save-deadline-edit-btn").click();
    await expect(page.getByTestId(`drawer-deadline-${deadlineId}`)).toContainText(/Due in 2d/i, {
      timeout: 10_000,
    });

    // Verify ICS feed updated DTSTART while preserving exact same UID
    const feedAfterRes = await context.request.get(`/api/ics/${icsToken}.ics`);
    expect(feedAfterRes.status()).toBe(200);
    const feedAfter = await feedAfterRes.text();
    expect(feedAfter).toContain(`UID:hk-deadline-${deadlineId}@cockpit`);
    expect(feedAfter).toContain(`DTSTART:${formatIcsUtcPrefix(updatedDue)}`);
    expect(feedAfter).not.toContain(`DTSTART:${formatIcsUtcPrefix(initialDue)}`);

    // Verify reminders outbox regenerated cleanly with zero duplicates
    const { data: outboxAfterEdit } = await admin
      .from("notification_outbox")
      .select("id, dedupe_key, send_at, status")
      .eq("user_id", userId)
      .eq("kind", "deadline")
      .eq("status", "pending");
    expect((outboxAfterEdit ?? []).length).toBe(2); // 24h and 6h offsets

    // Running reminders cron again must add ZERO duplicates
    const cronRes = await context.request.get("/api/cron/reminders", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(cronRes.status()).toBe(200);

    const { data: outboxAfterCron } = await admin
      .from("notification_outbox")
      .select("id, dedupe_key, status")
      .eq("user_id", userId)
      .eq("kind", "deadline")
      .eq("status", "pending");
    expect((outboxAfterCron ?? []).length).toBe(2);

    // Close drawer via its accessible Close button
    await page.getByTestId("card-drawer").getByRole("button", { name: "Close" }).click();
    await expect(page.getByTestId("card-drawer")).toHaveCount(0);

    // -------------------------------------------------------------------------
    // 7. Discover tab: CTFtime attribution, link-back, filters, Save to board
    // -------------------------------------------------------------------------
    await page.getByTestId("tab-discover").click();
    await expect(page.getByTestId("discover-tab")).toContainText("CTFtime");
    await expect(page.getByTestId("discover-results-list")).toContainText(
      ctftimeFixture[0]?.title ?? "",
    );
    const linkBack = page.getByTestId(
      `discover-linkback-e2e-${String(ctftimeFixture[0]?.id ?? "")}`,
    );
    await expect(linkBack).toHaveAttribute("href", ctftimeFixture[0]?.ctftime_url ?? "");

    await page.getByTestId("discover-mode-filter").selectOption("offline");
    await expect(page.getByTestId("discover-results-list")).toContainText(
      ctftimeFixture[1]?.title ?? "",
    );
    await page.getByTestId(`discover-save-e2e-${String(ctftimeFixture[1]?.id ?? "")}`).click();
    await expect(
      page.getByTestId(`discover-item-e2e-${String(ctftimeFixture[1]?.id ?? "")}`),
    ).toContainText("On board");

    // -------------------------------------------------------------------------
    // 8. Axe checks & screenshots at 1440, 1024, 390 px on /hackathons & /today
    // -------------------------------------------------------------------------
    await page.getByTestId("tab-board").click();
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "hackathons-1440.png"),
      fullPage: true,
    });

    await page.setViewportSize({ width: 1024, height: 800 });
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "hackathons-1024.png"),
      fullPage: true,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousA11yIssues(page);
    const overflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow390).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "hackathons-390.png"),
      fullPage: true,
    });

    // Archive & restore flow
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId(`open-card-${cardId}`).click();
    await page.getByTestId("drawer-archive-outcome-select").selectOption("won");
    await page.getByTestId("drawer-archive-btn").click();
    await expect(page.getByTestId("open-archive-btn")).toContainText("Archive (1)");
    await page.getByTestId("open-archive-btn").click();
    await expect(page.getByTestId(`archive-card-${cardId}`)).toContainText("Won");
    await page.getByTestId(`restore-card-${cardId}`).click();
    await expect(page.getByTestId("board-column-saved")).toContainText("Cockpit Cup 2026");
    await page.getByRole("button", { name: "Close" }).first().click();

    // -------------------------------------------------------------------------
    // 9. /today Up next rail shows updated deadline + /today JS stays < 200 KB gzipped
    // -------------------------------------------------------------------------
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
          jsBytesByPath.set(pathname, zlib.gzipSync(buf).length);
        } catch {
          // ignore
        }
      }
    };
    page.on("response", onResponse);
    await page.goto("/today", { waitUntil: "load" });
    await expect(page.getByTestId("today-up-next-deadlines")).toContainText("Cockpit Cup 2026");
    await expect(page.getByTestId(`today-deadline-${deadlineId}`)).toContainText(/Due in 2d/i);
    await page.waitForTimeout(1000);
    page.off("response", onResponse);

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
    const initialGzipKB = initialGzipBytes / 1024;
    process.stdout.write(
      `[/today Phase 4 JS budget] initial=${initialGzipKB.toFixed(2)} KB gzipped\n`,
    );
    expect(initialGzipKB).toBeGreaterThan(50);
    expect(initialGzipKB).toBeLessThan(200);

    await expectNoSeriousA11yIssues(page);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "today-1440.png"),
      fullPage: true,
    });
  });
});
