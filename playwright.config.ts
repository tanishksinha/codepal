import { defineConfig, devices } from "@playwright/test";

const MOCK_PORT = 54399;
const APP_PORT = 3000;

export default defineConfig({
  testDir: "./tests/e2e",
  testIgnore: /(codeforces-core|trio-palette|reminders|hackathons|activity|responsive)\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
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
      command: "node tests/e2e/mock-backend.mjs",
      url: `http://127.0.0.1:${String(MOCK_PORT)}/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        MOCK_BACKEND_PORT: String(MOCK_PORT),
      },
    },
    {
      command: "pnpm start",
      url: `http://localhost:${String(APP_PORT)}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        PORT: String(APP_PORT),
        SITE_URL_OVERRIDE: `http://localhost:${String(APP_PORT)}`,
        SUPABASE_URL_OVERRIDE: `http://127.0.0.1:${String(MOCK_PORT)}`,
        SUPABASE_PUBLISHABLE_KEY_OVERRIDE: "sb_publishable_e2e_test_key",
        NEXT_PUBLIC_SITE_URL: `http://localhost:${String(APP_PORT)}`,
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${String(MOCK_PORT)}`,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_e2e_test_key",
        SUPABASE_SECRET_KEY: "sb_secret_e2e_test_key",
        CRON_SECRET: "e2e-cron-secret-placeholder-32-chars",
        UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${String(MOCK_PORT)}`,
        UPSTASH_REDIS_REST_TOKEN: "e2e-upstash-token",
      },
    },
  ],
});
