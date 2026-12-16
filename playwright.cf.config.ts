import crypto from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { generateVAPIDKeys } from "web-push";

const CF_FIXTURE_PORT = 54398;
const NOTIFY_FIXTURE_PORT = 54397;
const APP_PORT = 3001;
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPABASE_PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SUPABASE_SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";
const CRON_SECRET = process.env.LOCAL_CRON_SECRET ?? "local-e2e-cron-secret-32-chars-min";
const TELEGRAM_WEBHOOK_SECRET =
  process.env.LOCAL_TELEGRAM_WEBHOOK_SECRET ?? "local-e2e-telegram-secret-32-chars";

// Generate ephemeral test-only keys per Playwright run so no private keys are committed.
const EPHEMERAL_ENCRYPTION_KEY =
  process.env.LOCAL_NOTIFICATIONS_ENCRYPTION_KEY ?? crypto.randomBytes(32).toString("base64");
const EPHEMERAL_VAPID = generateVAPIDKeys();

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /(codeforces-core|trio-palette|reminders|hackathons|activity|responsive)\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  timeout: 120_000,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${String(APP_PORT)}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "node tests/e2e/cf-fixture-server.mjs",
      url: `http://127.0.0.1:${String(CF_FIXTURE_PORT)}/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        CF_FIXTURE_PORT: String(CF_FIXTURE_PORT),
      },
    },
    {
      command: "node tests/e2e/notify-fixture-server.mjs",
      url: `http://127.0.0.1:${String(NOTIFY_FIXTURE_PORT)}/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        NOTIFY_FIXTURE_PORT: String(NOTIFY_FIXTURE_PORT),
      },
    },
    {
      command: `pnpm start -p ${String(APP_PORT)}`,
      url: `http://localhost:${String(APP_PORT)}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        PORT: String(APP_PORT),
        SITE_URL_OVERRIDE: `http://localhost:${String(APP_PORT)}`,
        SUPABASE_URL_OVERRIDE: SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY_OVERRIDE: SUPABASE_PUBLISHABLE_KEY,
        VAPID_PUBLIC_KEY_OVERRIDE: EPHEMERAL_VAPID.publicKey,
        NEXT_PUBLIC_SITE_URL: `http://localhost:${String(APP_PORT)}`,
        NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: SUPABASE_PUBLISHABLE_KEY,
        NEXT_PUBLIC_VAPID_PUBLIC_KEY: EPHEMERAL_VAPID.publicKey,
        SUPABASE_SECRET_KEY,
        UPSTASH_REDIS_REST_URL: REDIS_URL,
        UPSTASH_REDIS_REST_TOKEN: REDIS_TOKEN,
        CRON_SECRET,
        CODEFORCES_API_BASE: `http://127.0.0.1:${String(CF_FIXTURE_PORT)}/api`,
        GITHUB_TOKEN: "e2e-github-fixture-token",
        GITHUB_API_BASE: `http://127.0.0.1:${String(CF_FIXTURE_PORT)}`,
        NOTIFICATIONS_ENCRYPTION_KEY: EPHEMERAL_ENCRYPTION_KEY,
        TELEGRAM_BOT_TOKEN: "123456:e2e-telegram-bot-token",
        TELEGRAM_BOT_USERNAME: "cockpit_e2e_bot",
        TELEGRAM_WEBHOOK_SECRET,
        TELEGRAM_API_BASE: `http://127.0.0.1:${String(NOTIFY_FIXTURE_PORT)}`,
        DISCORD_WEBHOOK_ALLOW_ORIGIN: `http://127.0.0.1:${String(NOTIFY_FIXTURE_PORT)}`,
        RESEND_API_KEY: "re_e2e_test_key",
        EMAIL_FROM: "Cockpit <onboarding@resend.dev>",
        RESEND_API_BASE: `http://127.0.0.1:${String(NOTIFY_FIXTURE_PORT)}`,
        VAPID_PRIVATE_KEY: EPHEMERAL_VAPID.privateKey,
        VAPID_SUBJECT: "mailto:e2e@example.com",
        WEBPUSH_ALLOW_LOCAL_ENDPOINT: "true",
      },
    },
  ],
});
