import { defineConfig, devices } from "@playwright/test";

const CF_FIXTURE_PORT = 54398;
const APP_PORT = 3001;
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPABASE_PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SUPABASE_SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";
const CRON_SECRET = process.env.LOCAL_CRON_SECRET ?? "local-e2e-cron-secret-32-chars-min";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /(codeforces-core|trio-palette)\.spec\.ts/,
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
      command: `pnpm start -p ${String(APP_PORT)}`,
      url: `http://localhost:${String(APP_PORT)}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        PORT: String(APP_PORT),
        SITE_URL_OVERRIDE: `http://localhost:${String(APP_PORT)}`,
        SUPABASE_URL_OVERRIDE: SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY_OVERRIDE: SUPABASE_PUBLISHABLE_KEY,
        NEXT_PUBLIC_SITE_URL: `http://localhost:${String(APP_PORT)}`,
        NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: SUPABASE_PUBLISHABLE_KEY,
        SUPABASE_SECRET_KEY,
        UPSTASH_REDIS_REST_URL: REDIS_URL,
        UPSTASH_REDIS_REST_TOKEN: REDIS_TOKEN,
        CRON_SECRET,
        CODEFORCES_API_BASE: `http://127.0.0.1:${String(CF_FIXTURE_PORT)}/api`,
      },
    },
  ],
});
