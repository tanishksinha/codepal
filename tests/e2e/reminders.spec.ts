import crypto from "node:crypto";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type BrowserContext, type Page, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";
import type { Database } from "../../src/lib/db/types";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "test-results/screenshots/phase3";
const NOTIFY_FIXTURE_BASE = "http://127.0.0.1:54397";
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";
const CRON_SECRET = process.env.LOCAL_CRON_SECRET ?? "local-e2e-cron-secret-32-chars-min";
const TELEGRAM_WEBHOOK_SECRET =
  process.env.LOCAL_TELEGRAM_WEBHOOK_SECRET ?? "local-e2e-telegram-secret-32-chars";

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

async function signInAndSetCookie(context: BrowserContext, email: string, password: string) {
  const anonClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const signIn = await anonClient.auth.signInWithPassword({ email, password });
  if (signIn.error) {
    throw new Error(`Sign-in failed for ${email}: ${signIn.error.message}`);
  }

  const cookieValue = `base64-${encodeBase64Url(JSON.stringify(signIn.data.session))}`;
  const chunkSize = 3180;
  const cookies: Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    httpOnly: boolean;
    sameSite: "Lax";
  }> = [];

  if (cookieValue.length <= chunkSize) {
    cookies.push({
      name: "sb-127-auth-token",
      value: cookieValue,
      domain: "localhost",
      path: "/",
      httpOnly: false,
      sameSite: "Lax",
    });
  } else {
    for (let i = 0, idx = 0; i < cookieValue.length; i += chunkSize, idx += 1) {
      cookies.push({
        name: `sb-127-auth-token.${String(idx)}`,
        value: cookieValue.slice(i, i + chunkSize),
        domain: "localhost",
        path: "/",
        httpOnly: false,
        sameSite: "Lax",
      });
    }
  }

  await context.addCookies(cookies);
}

interface DeliveriesSnapshot {
  telegram: Array<{ body: { text?: string; chat_id?: string } }>;
  discord: Array<{ body: { content?: string } }>;
  resend: Array<{ body: { to?: string[]; subject?: string; text?: string } }>;
  webpush: Array<{ path: string; hasVapidAuth: boolean; encryptedBytes: number }>;
}

async function getDeliveries(): Promise<DeliveriesSnapshot> {
  const res = await fetch(`${NOTIFY_FIXTURE_BASE}/__control/deliveries`);
  return (await res.json()) as DeliveriesSnapshot;
}

test.describe("Phase 3 Reminders E2E (all 4 channels, encryption, cron idempotency, stale drop, auto-disable, axe)", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const redis = new Redis({ url: REDIS_URL, token: REDIS_TOKEN });

  let userId = "";
  let noreplyUserId = "";
  const suffix = String(Date.now());
  const email = `e2e-reminders-${suffix}@example.com`;
  const noreplyEmail = `99999+private-${suffix}@users.noreply.github.com`;
  const password = "E2E-Phase3-Password-99!";

  test.beforeAll(async () => {
    await fetch(`${NOTIFY_FIXTURE_BASE}/__control/reset`, { method: "POST" });
    await redis.flushdb();

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Reminder Tester", user_name: "remtester" },
    });
    if (created.error) throw new Error(created.error.message);
    userId = created.data.user.id;

    await admin
      .from("profiles")
      .update({ onboarding_done: true, timezone: "Asia/Kolkata" })
      .eq("id", userId);

    const createdNoreply = await admin.auth.admin.createUser({
      email: noreplyEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Private Email User" },
    });
    if (createdNoreply.error) throw new Error(createdNoreply.error.message);
    noreplyUserId = createdNoreply.data.user.id;

    await admin
      .from("profiles")
      .update({ onboarding_done: true, timezone: "Asia/Kolkata" })
      .eq("id", noreplyUserId);

    // Seed upcoming contests: one starting in 60 minutes (reminder due NOW!) and one in 24h
    const nowMs = Date.now();
    await admin.from("cf_contests").upsert(
      [
        {
          id: 99001,
          name: "Codeforces Round 990 (Div. 2)",
          type: "CF",
          phase: "BEFORE",
          start_time: new Date(nowMs + 60 * 60_000).toISOString(),
          duration_seconds: 7200,
        },
        {
          id: 99002,
          name: "Codeforces Round 991 (Div. 3)",
          type: "ICPC",
          phase: "BEFORE",
          start_time: new Date(nowMs + 2 * 86_400_000).toISOString(),
          duration_seconds: 7200,
        },
      ],
      { onConflict: "id" },
    );
  });

  test.afterAll(async () => {
    await fetch(`${NOTIFY_FIXTURE_BASE}/__control/reset`, { method: "POST" });
    await admin.from("cf_contests").delete().in("id", [99001, 99002]);
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (noreplyUserId) await admin.auth.admin.deleteUser(noreplyUserId);
  });

  test("rejects unauthorized cron and Telegram webhook calls", async ({ request }) => {
    const noCronAuth = await request.get("/api/cron/reminders");
    expect(noCronAuth.status()).toBe(401);

    const badWebhook = await request.post("/api/telegram/webhook", {
      headers: { "x-telegram-bot-api-secret-token": "wrong-secret" },
      data: { update_id: 1 },
    });
    expect(badWebhook.status()).toBe(401);
  });

  test("shows clear unavailable state when sign-in account has a private noreply email", async ({
    page,
    context,
  }) => {
    await signInAndSetCookie(context, noreplyEmail, password);
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("email-unavailable-state")).toBeVisible();
    await expect(page.getByTestId("email-unavailable-state")).toContainText(/private noreply/i);
  });

  test("configures all 4 channels with encrypted secrets, runs idempotent cron, drops 10m-late reminder, auto-disables after 3 failures, and passes axe + responsive screenshots", async ({
    page,
    context,
    request,
  }) => {
    await signInAndSetCookie(context, email, password);

    // Prepare real P-256 ECDH keys for browser PushManager stub so web-push encrypts a genuine payload
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.generateKeys();
    const p256dh = ecdh.getPublicKey().toString("base64url");
    const authKey = crypto.randomBytes(16).toString("base64url");
    const pushEndpoint = `${NOTIFY_FIXTURE_BASE}/webpush/e2e-sub-1`;

    await page.addInitScript(
      ({ endpoint, p256dhKey, authSecret }) => {
        Object.defineProperty(window, "Notification", {
          configurable: true,
          value: {
            permission: "granted",
            requestPermission: () => Promise.resolve("granted"),
          },
        });
        Object.defineProperty(window, "PushManager", {
          configurable: true,
          value: function PushManager() {},
        });
        const fakeSub = {
          endpoint,
          toJSON: () => ({
            endpoint,
            keys: { p256dh: p256dhKey, auth: authSecret },
          }),
        };
        const fakeRegistration = {
          pushManager: {
            getSubscription: () => Promise.resolve(null),
            subscribe: () => Promise.resolve(fakeSub),
          },
        };
        Object.defineProperty(navigator, "serviceWorker", {
          configurable: true,
          value: {
            register: () => Promise.resolve(fakeRegistration),
            ready: Promise.resolve(fakeRegistration),
          },
        });
      },
      { endpoint: pushEndpoint, p256dhKey: p256dh, authSecret: authKey },
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("channels-empty-state")).toBeVisible();

    // 1. Add Discord webhook (tests on save) + send test
    const discordWebhookUrl = `${NOTIFY_FIXTURE_BASE}/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz012345`;
    await page.getByTestId("discord-webhook-input").fill(discordWebhookUrl);
    await page.getByTestId("add-discord-channel").click();
    await expect(page.getByTestId("channel-row-discord")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("channel-row-discord")).toContainText("discord …/2345");
    // Ensure raw webhook secret is never rendered in the page
    expect(await page.content()).not.toContain("AbCdEfGhIjKlMnOpQrStUvWxYz");

    await page.getByTestId("channel-test-discord").click();
    await expect.poll(async () => (await getDeliveries()).discord.length).toBeGreaterThanOrEqual(2);

    // 2. Link Telegram via deep-link token + simulated webhook /start + send test
    await page.getByTestId("add-telegram-channel").click();
    const tgLinkEl = page.getByTestId("telegram-deeplink");
    await expect(tgLinkEl).toBeVisible({ timeout: 10_000 });
    const href = await tgLinkEl.getAttribute("href");
    expect(href).toMatch(/^https:\/\/t\.me\/cockpit_e2e_bot\?start=[A-Za-z0-9_-]+$/);
    const startToken = new URL(href ?? "").searchParams.get("start");
    expect(startToken).toBeTruthy();

    const webhookRes = await request.post("/api/telegram/webhook", {
      headers: { "x-telegram-bot-api-secret-token": TELEGRAM_WEBHOOK_SECRET },
      data: {
        update_id: 9001,
        message: {
          message_id: 10,
          from: { id: 55512345, username: "e2e_tg_coder" },
          chat: { id: 55512345, type: "private", username: "e2e_tg_coder" },
          text: `/start ${String(startToken)}`,
        },
      },
    });
    expect(webhookRes.status()).toBe(200);
    await page.getByTestId("telegram-check-status").click();
    await expect(page.getByTestId("channel-row-telegram")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("channel-row-telegram")).toContainText("@e2e_tg_coder");

    await page.getByTestId("channel-test-telegram").click();
    await expect
      .poll(async () => (await getDeliveries()).telegram.length)
      .toBeGreaterThanOrEqual(2);

    // 3. Enable Email channel + send test
    await page.getByTestId("add-email-channel").click();
    await expect(page.getByTestId("channel-row-email")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("channel-row-email")).toContainText("e•••@example.com");

    await page.getByTestId("channel-test-email").click();
    await expect.poll(async () => (await getDeliveries()).resend.length).toBeGreaterThanOrEqual(2);

    // 4. Enable Web Push channel + send test
    await page.getByTestId("add-webpush-channel").click();
    await expect(page.getByTestId("channel-row-webpush")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("channel-test-webpush").click();
    await expect.poll(async () => (await getDeliveries()).webpush.length).toBeGreaterThanOrEqual(2);
    const wpDeliveries = (await getDeliveries()).webpush;
    expect(wpDeliveries[0]?.hasVapidAuth).toBe(true);
    expect(wpDeliveries[0]?.encryptedBytes).toBeGreaterThan(0);

    // 5. Verify ALL 4 channel configs are encrypted in Postgres (no plaintext secrets!)
    const dbChannels = await admin
      .from("notification_channels")
      .select("id, type, config")
      .eq("user_id", userId);
    expect(dbChannels.data).toHaveLength(4);
    for (const row of dbChannels.data ?? []) {
      const cfg = row.config as Record<string, unknown>;
      expect(cfg.v).toBe(1);
      expect(typeof cfg.iv).toBe("string");
      expect(typeof cfg.ct).toBe("string");
      expect(typeof cfg.tag).toBe("string");
      const rawJson = JSON.stringify(cfg);
      expect(rawJson).not.toContain("AbCdEfGh");
      expect(rawJson).not.toContain("55512345");
      expect(rawJson).not.toContain(email);
      expect(rawJson).not.toContain(pushEndpoint);
    }

    // 6. Calendar token rotation confirmation step
    const prevFeedVal = await page.locator("#settings-ics-feed").inputValue();
    await page.getByTestId("settings-rotate-ics").click();
    await page.getByTestId("settings-confirm-rotate-ics").click();
    await expect(page.getByText("Calendar feed token rotated", { exact: true })).toBeVisible({
      timeout: 10_000,
    });
    const nextFeedVal = await page.locator("#settings-ics-feed").inputValue();
    expect(nextFeedVal).not.toBe(prevFeedVal);

    // 7. Axe + responsive screenshots of /settings (1440, 1024, 390)
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "settings-1440.png"), fullPage: true });
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "settings-1024.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "settings-390.png"), fullPage: true });

    // 8. /contests "Remind me" toggle + axe + screenshots (1440, 1024, 390)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/contests", { waitUntil: "networkidle" });
    const remindBtn = page.getByTestId("contest-remind-99001");
    await expect(remindBtn).toBeVisible();
    await expect(remindBtn).toHaveAttribute("aria-pressed", "true");
    // Toggle mute -> unmute
    await remindBtn.click();
    await expect(remindBtn).toHaveAttribute("aria-pressed", "false");
    await remindBtn.click();
    await expect(remindBtn).toHaveAttribute("aria-pressed", "true");

    await expectNoSeriousA11yIssues(page);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "contests-1440.png"), fullPage: true });
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "contests-1024.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "contests-390.png"), fullPage: true });

    // 9. Cron generator + dispatcher: idempotent when run twice, delivers due 60m reminder
    await fetch(`${NOTIFY_FIXTURE_BASE}/__control/reset`, { method: "POST" });

    const cron1 = await request.get("/api/cron/reminders", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(cron1.status()).toBe(200);
    const body1 = (await cron1.json()) as {
      ok: boolean;
      report: { dispatch: { sent: number } };
    };
    expect(body1.ok).toBe(true);
    expect(body1.report.dispatch.sent).toBeGreaterThanOrEqual(4);

    const outboxAfter1 = await admin.from("notification_outbox").select("id").eq("user_id", userId);
    const countAfter1 = outboxAfter1.data?.length ?? 0;
    expect(countAfter1).toBeGreaterThanOrEqual(4);

    // Run cron a second time immediately -> zero duplicate rows, zero duplicate sends
    const cron2 = await request.get("/api/cron/reminders", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(cron2.status()).toBe(200);
    const outboxAfter2 = await admin.from("notification_outbox").select("id").eq("user_id", userId);
    expect(outboxAfter2.data?.length).toBe(countAfter1);

    const deliveredAfterCron = await getDeliveries();
    expect(deliveredAfterCron.discord.length).toBe(1);
    expect(deliveredAfterCron.telegram.length).toBe(1);
    expect(deliveredAfterCron.resend.length).toBe(1);
    expect(deliveredAfterCron.webpush.length).toBe(1);
    expect(deliveredAfterCron.discord[0]?.body.content).toContain("Codeforces Round 990 (Div. 2)");

    // 10. A contest reminder 10 minutes late is dropped, never sent stale
    const discordChannel = (dbChannels.data ?? []).find((c) => c.type === "discord");
    expect(discordChannel).toBeDefined();
    const discordChannelId = discordChannel?.id ?? "";
    const staleKey = `contest:99001:stale10:${userId}:${discordChannelId}`;
    await admin.from("notification_outbox").insert({
      user_id: userId,
      channel_id: discordChannelId,
      dedupe_key: staleKey,
      kind: "contest",
      payload: {
        title: "Stale contest",
        body: "Should be dropped",
        url: "https://codeforces.com/contestRegistration/99001",
      },
      send_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    });

    const cronStale = await request.get("/api/cron/reminders", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(cronStale.status()).toBe(200);
    const staleRow = await admin
      .from("notification_outbox")
      .select("status, last_error")
      .eq("dedupe_key", staleKey)
      .single();
    expect(staleRow.data?.status).toBe("dropped");
    expect(staleRow.data?.last_error).toBe("stale_contest_reminder");
    // Still only 1 Discord delivery (the stale one was NOT sent)
    expect((await getDeliveries()).discord.length).toBe(1);

    // 11. 3 consecutive delivery failures auto-disable channel and flag it in /settings
    await fetch(`${NOTIFY_FIXTURE_BASE}/__control/fail`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "discord", status: 500 }),
    });

    const dueNowIso = new Date(Date.now() - 10_000).toISOString();
    await admin.from("notification_outbox").insert(
      [1, 2, 3].map((n) => ({
        user_id: userId,
        channel_id: discordChannelId,
        dedupe_key: `fail-test:${suffix}:${String(n)}`,
        kind: "contest" as const,
        payload: {
          title: `Fail ${String(n)}`,
          body: `Fail ${String(n)}`,
          url: "https://codeforces.com",
        },
        send_at: dueNowIso,
      })),
    );

    const cronFail = await request.get("/api/cron/reminders", {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(cronFail.status()).toBe(200);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("channel-status-discord")).toContainText(
      /Disabled after 3 failed sends/i,
    );
  });
});
