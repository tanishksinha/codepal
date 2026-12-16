import { after, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientEnv } from "@/env/client";
import { isSameOriginRequest } from "@/lib/auth/redirect";
import { getCfSyncState } from "@/lib/db/queries";
import { getCodeforcesCacheStore } from "@/lib/integrations/codeforces/server";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { acquireCodeforcesSyncLease, runCodeforcesSyncSlice } from "@/lib/sync/runner";
import { syncGithubActivityForUser } from "@/lib/sync/github";
import { formatSyncProgressLine, parseSyncCursor } from "@/lib/sync/state-machine";

export const maxDuration = 60;

const MANUAL_COOLDOWN_SECONDS = 60;

const PostBodySchema = z.object({
  mode: z.enum(["lazy", "manual"]).default("lazy"),
});

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`sync:get:ip:${ip}`);
  if (!ipLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const syncState = await getCfSyncState(supabase, user.id);
  const cursor = parseSyncCursor(syncState?.cursor);

  // If a previous slice timed out or released its lease while still running,
  // synchronously acquire the next lease before kicking off the slice in after().
  if (syncState?.status === "running") {
    const leaseExpired =
      !syncState.leaseUntil || new Date(syncState.leaseUntil).getTime() <= Date.now();
    if (leaseExpired) {
      const resumedLease = await acquireCodeforcesSyncLease(user.id, { force: false });
      if (resumedLease.outcome === "acquired") {
        after(async () => {
          await runCodeforcesSyncSlice(user.id, { preacquiredLease: resumedLease });
        });
      }
    }
  }

  const hasPartialData =
    syncState?.lastSuccessAt !== null ||
    (cursor !== null &&
      (cursor.step === "done" ||
        cursor.fetched > 0 ||
        (cursor.contestsCount !== undefined && cursor.contestsCount > 0)));

  return NextResponse.json({
    status: syncState?.status ?? "idle",
    lastSyncedAt: syncState?.lastSyncedAt ?? null,
    lastSuccessAt: syncState?.lastSuccessAt ?? null,
    lastError: syncState?.lastError ?? null,
    cursor,
    progressLine: cursor ? formatSyncProgressLine(cursor) : null,
    hasPartialData,
  });
}

export async function POST(request: NextRequest) {
  const env = getClientEnv();
  if (!isSameOriginRequest(request, env.NEXT_PUBLIC_SITE_URL)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`sync:post:ip:${ip}`);
  if (!ipLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userLimit = await checkRouteRateLimit(`sync:post:user:${user.id}`);
  if (!userLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let rawBody: unknown = {};
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      rawBody = JSON.parse(text) as unknown;
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = PostBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid sync mode" }, { status: 400 });
  }

  const { mode } = parsed.data;
  const admin = createSupabaseAdminClient();
  await admin
    .from("profiles")
    .update({ last_active_at: new Date().toISOString() })
    .eq("id", user.id);

  const cooldownKey = `sync:cooldown:${user.id}`;
  const cache = getCodeforcesCacheStore();
  if (mode === "manual") {
    try {
      const existing = await cache.get(cooldownKey);
      if (existing) {
        const untilMs = Number(existing);
        const retryAfterSeconds = Math.max(1, Math.ceil((untilMs - Date.now()) / 1000));
        return NextResponse.json(
          { error: "Sync cooldown active", retryAfterSeconds },
          {
            status: 429,
            headers: { "Retry-After": String(retryAfterSeconds) },
          },
        );
      }
    } catch {
      // If Redis is momentarily unreachable, proceed rather than blocking manual sync.
    }
  }

  // Acquire the sync lease and persist status='running' synchronously before returning 202
  // so an immediate GET /api/sync never observes stale 'idle' before after() starts (D-020).
  const lease = await acquireCodeforcesSyncLease(user.id, { force: mode === "manual" });

  if (lease.outcome === "skipped_fresh") {
    // Even when Codeforces is fresh, still check lazy GitHub refresh if configured.
    const { data: ghProfile } = await admin
      .from("profiles")
      .select("github_username")
      .eq("id", user.id)
      .maybeSingle();
    if (ghProfile?.github_username) {
      after(async () => {
        await syncGithubActivityForUser(user.id, { force: false });
      });
    }
    return NextResponse.json({
      accepted: false,
      status: "fresh",
      lastSyncedAt: lease.lastSyncedAt,
    });
  }

  if (lease.outcome === "skipped_locked") {
    return NextResponse.json({ accepted: true, status: "running" }, { status: 202 });
  }

  if (lease.outcome === "error") {
    return NextResponse.json(
      { error: lease.errorCode },
      { status: lease.errorCode === "profile_not_found" ? 404 : 500 },
    );
  }

  if (mode === "manual") {
    try {
      await cache.set(
        cooldownKey,
        String(Date.now() + MANUAL_COOLDOWN_SECONDS * 1000),
        MANUAL_COOLDOWN_SECONDS,
      );
    } catch {
      // If Redis is momentarily unreachable, proceed rather than failing an acquired sync.
    }
  }

  after(async () => {
    await runCodeforcesSyncSlice(user.id, {
      force: mode === "manual",
      preacquiredLease: lease,
    });
    await syncGithubActivityForUser(user.id, { force: mode === "manual" });
  });

  return NextResponse.json({ accepted: true, status: "running" }, { status: 202 });
}
