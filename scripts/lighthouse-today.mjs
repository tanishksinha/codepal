import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";

const APP_PORT = Number(process.env.LIGHTHOUSE_PORT ?? 3002);
const TARGET_BASE = process.env.LIGHTHOUSE_BASE_URL ?? `http://localhost:${String(APP_PORT)}`;
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY =
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SECRET_KEY =
  process.env.LOCAL_SUPABASE_SECRET_KEY ?? "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";
const REDIS_URL = process.env.LOCAL_REDIS_URL ?? "http://127.0.0.1:8079";
const REDIS_TOKEN = process.env.LOCAL_REDIS_TOKEN ?? "local-dev-upstash-token";

const MIN_PERF_SCORE = Number(process.env.LIGHTHOUSE_MIN_PERF ?? 95);
const MAX_LCP_MS = Number(process.env.LIGHTHOUSE_MAX_LCP_MS ?? 1500);

function log(line) {
  process.stdout.write(`${line}\n`);
}

function encodeBase64Url(str) {
  return Buffer.from(str, "utf8").toString("base64url");
}

async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitForDevToolsPort(userDataDir, timeoutMs) {
  const portFile = path.join(userDataDir, "DevToolsActivePort");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(portFile)) {
      const firstLine = fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0]?.trim();
      const port = Number(firstLine);
      if (Number.isInteger(port) && port > 0) return port;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Chromium DevToolsActivePort in ${userDataDir}`);
}

function startLocalServer() {
  const rootDir = path.resolve(import.meta.dirname, "..");
  const nextJsBin = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");
  return spawn(process.execPath, [nextJsBin, "start", "-p", String(APP_PORT)], {
    cwd: rootDir,
    stdio: "ignore",
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      SITE_URL_OVERRIDE: TARGET_BASE,
      SUPABASE_URL_OVERRIDE: SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY_OVERRIDE: PUBLISHABLE_KEY,
      NEXT_PUBLIC_SITE_URL: TARGET_BASE,
      NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
      SUPABASE_SECRET_KEY: SECRET_KEY,
      UPSTASH_REDIS_REST_URL: REDIS_URL,
      UPSTASH_REDIS_REST_TOKEN: REDIS_TOKEN,
      CRON_SECRET: process.env.CRON_SECRET ?? "local-lighthouse-cron-secret-32-chars",
    },
  });
}

async function main() {
  const admin = createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const shouldStartServer = !process.env.LIGHTHOUSE_BASE_URL;
  const server = shouldStartServer ? startLocalServer() : null;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-lh-"));
  let userId = "";
  let chromeProc = null;

  try {
    if (shouldStartServer) {
      log(`[lighthouse] Starting local production server on ${TARGET_BASE} ...`);
      await waitForHttp(TARGET_BASE, 60_000);
    }

    const suffix = String(Date.now());
    const email = `lighthouse-${suffix}@cockpit.local`;
    const password = "Lighthouse-Test-Password-99!";
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Lighthouse Auditor", user_name: "lh-auditor" },
    });
    if (created.error) throw new Error(created.error.message);
    userId = created.data.user.id;

    await admin
      .from("profiles")
      .update({ onboarding_done: true, timezone: "Asia/Kolkata" })
      .eq("id", userId);

    const anon = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await anon.auth.signInWithPassword({ email, password });
    if (signIn.error || !signIn.data.session) {
      throw new Error(signIn.error?.message ?? "Sign-in failed");
    }

    const encodedSession = `base64-${encodeBase64Url(JSON.stringify(signIn.data.session))}`;
    const targetUrl = `${TARGET_BASE}/today`;
    const hostname = new URL(TARGET_BASE).hostname;

    log("[lighthouse] Launching Chromium for cache warm-up ...");
    chromeProc = spawn(
      chromium.executablePath(),
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${userDataDir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--no-sandbox",
        "about:blank",
      ],
      { stdio: "ignore" },
    );

    const debugPort = await waitForDevToolsPort(userDataDir, 20_000);
    await waitForHttp(`http://127.0.0.1:${String(debugPort)}/json/version`, 15_000);

    // Connect Playwright over CDP solely to plant the auth cookie and warm HTTP cache, then disconnect.
    const cdpBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${String(debugPort)}`);
    const defaultContext = cdpBrowser.contexts()[0];
    if (!defaultContext) throw new Error("No default browser context on CDP target");
    await defaultContext.addCookies([
      {
        name: "sb-127-auth-token",
        value: encodedSession,
        domain: hostname,
        path: "/",
        httpOnly: false,
        sameSite: "Lax",
      },
    ]);

    const page = defaultContext.pages()[0] ?? (await defaultContext.newPage());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(targetUrl, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-page="today"]', { timeout: 15_000 });
    await page.reload({ waitUntil: "networkidle" });
    await cdpBrowser.close();

    log(`[lighthouse] Auditing ${targetUrl} (desktop preset, warm cache) ...`);
    const result = await lighthouse(
      targetUrl,
      {
        port: debugPort,
        output: "json",
        logLevel: "error",
        onlyCategories: ["performance", "accessibility"],
        disableStorageReset: true,
      },
      desktopConfig,
    );

    if (!result || !result.lhr) {
      throw new Error("Lighthouse returned no report");
    }

    const { lhr } = result;
    const perfScore = Math.round((lhr.categories.performance?.score ?? 0) * 100);
    const a11yScore = Math.round((lhr.categories.accessibility?.score ?? 0) * 100);
    const lcpMs = Math.round(lhr.audits["largest-contentful-paint"]?.numericValue ?? 0);
    const fcpMs = Math.round(lhr.audits["first-contentful-paint"]?.numericValue ?? 0);
    const cls = Number((lhr.audits["cumulative-layout-shift"]?.numericValue ?? 0).toFixed(4));
    const tbtMs = Math.round(lhr.audits["total-blocking-time"]?.numericValue ?? 0);

    const outDir = path.resolve(import.meta.dirname, "..", "test-results", "lighthouse");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "today-lhr.json"), JSON.stringify(lhr, null, 2));

    log(
      `[lighthouse] Performance:   ${String(perfScore)} / 100 (target >= ${String(MIN_PERF_SCORE)})`,
    );
    log(`[lighthouse] Accessibility: ${String(a11yScore)} / 100`);
    log(`[lighthouse] LCP:           ${String(lcpMs)} ms (target < ${String(MAX_LCP_MS)} ms)`);
    log(`[lighthouse] FCP:           ${String(fcpMs)} ms`);
    log(`[lighthouse] CLS:           ${String(cls)}`);
    log(`[lighthouse] TBT:           ${String(tbtMs)} ms`);

    if (perfScore < MIN_PERF_SCORE || lcpMs >= MAX_LCP_MS) {
      process.exitCode = 1;
      log("FAIL: /today did not meet Lighthouse performance or LCP targets.");
    } else {
      log("PASS: /today met Lighthouse performance (>= 95) and LCP (< 1.5 s) targets.");
    }
  } finally {
    if (chromeProc) {
      chromeProc.kill();
    }
    if (userId) {
      await admin.auth.admin.deleteUser(userId).catch(() => {});
    }
    if (server) {
      server.kill();
    }
    await new Promise((r) => setTimeout(r, 300));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Windows may briefly hold locks on Chromium temp profile files after kill.
    }
  }
}

await main();
