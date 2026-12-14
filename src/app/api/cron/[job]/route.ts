import crypto from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getServerEnv } from "@/env/server";
import { runCfSyncCron } from "../../../../../workers/cf-sync";

export const maxDuration = 60;

function isAuthorizedCron(request: NextRequest, expectedSecret: string): boolean {
  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice("Bearer ".length).trim();
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export async function GET(request: NextRequest, context: { params: Promise<{ job: string }> }) {
  const { CRON_SECRET } = getServerEnv();
  if (!CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }

  if (!isAuthorizedCron(request, CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { job } = await context.params;
  if (job !== "cf-sync") {
    return NextResponse.json({ error: "Unknown cron job" }, { status: 404 });
  }

  const report = await runCfSyncCron();
  return NextResponse.json({ ok: true, job, report });
}
