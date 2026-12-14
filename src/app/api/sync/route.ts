import { after, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientEnv } from "@/env/client";
import { isSameOriginRequest } from "@/lib/auth/redirect";
import { getCfSyncState } from "@/lib/db/queries";
import {
  CF_CACHE_TTL_SECONDS,
  getCodeforcesCacheStore,
  isSharedCacheFresh,
} from "@/lib/integrations/codeforces/server";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { runCodeforcesSyncSlice } from "@/lib/sync/runner";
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

  // If a previous slice timed out or released its lease while still running, kick off the next slice.
  if (syncState?.status === "running") {
    const leaseExpired =
      !syncState.leaseUntil || new Date(syncState.leaseUntil).getTime() <= Date.now();
    if (leaseExpired) {
      after(async () => {
        await runCodeforcesSyncSlice(user.id);
      });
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

  if (mode === "manual") {
    const cooldownKey = `sync:cooldown:${user.id}`;
    const cache = getCodeforcesCacheStore();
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
      await cache.set(
        cooldownKey,
        String(Date.now() + MANUAL_COOLDOWN_SECONDS * 1000),
        MANUAL_COOLDOWN_SECONDS,
      );
    } catch {
      // If Redis is momentarily unreachable, proceed rather than blocking manual sync.
    }
  } else {
    // Lazy sync: skip cleanly if both user submissions and contests are fresh.
    const syncState = await getCfSyncState(supabase, user.id);
    if (
      syncState &&
      syncState.status !== "running" &&
      syncState.lastSyncedAt &&
      Date.now() - new Date(syncState.lastSyncedAt).getTime() <
        CF_CACHE_TTL_SECONDS.userStatus * 1000
    ) {
      const contestsFresh = await isSharedCacheFresh("contests", CF_CACHE_TTL_SECONDS.contestList);
      if (contestsFresh) {
        return NextResponse.json({
          accepted: false,
          status: "fresh",
          lastSyncedAt: syncState.lastSyncedAt,
        });
      }
    }
  }

  after(async () => {
    await runCodeforcesSyncSlice(user.id, { force: mode === "manual" });
  });

  return NextResponse.json({ accepted: true, status: "running" }, { status: 202 });
}
