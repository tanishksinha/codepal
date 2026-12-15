import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { buildContestsFeedIcs } from "@/lib/ics";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const TokenSchema = z
  .string()
  .min(32)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

/**
 * Personal calendar feed at /api/ics/[token] or /api/ics/[token].ics (SPEC section 8.1).
 * Looks up the 32-byte token server-side and returns upcoming contests with stable UIDs.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`ics:feed:ip:${ip}`);
  if (!ipLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const { token: rawParam } = await context.params;
  const cleaned = rawParam.endsWith(".ics") ? rawParam.slice(0, -4) : rawParam;
  const parsed = TokenSchema.safeParse(cleaned);
  if (!parsed.success) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const admin = createSupabaseAdminClient();
  const { data: tokenRow } = await admin
    .from("ics_tokens")
    .select("user_id")
    .eq("token", parsed.data)
    .maybeSingle();

  if (!tokenRow) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const [contestsRes, prefsRes, overridesRes] = await Promise.all([
    admin
      .from("cf_contests")
      .select("id, name, start_time, duration_seconds")
      .eq("phase", "BEFORE")
      .not("start_time", "is", null)
      .order("start_time", { ascending: true })
      .limit(50),
    admin
      .from("notification_prefs")
      .select("contest_reminders_enabled")
      .eq("user_id", tokenRow.user_id)
      .maybeSingle(),
    admin.from("contest_reminders").select("contest_id, enabled").eq("user_id", tokenRow.user_id),
  ]);

  const masterEnabled = prefsRes.data?.contest_reminders_enabled ?? true;
  const mutedIds = new Set(
    (overridesRes.data ?? []).filter((r) => !r.enabled).map((r) => r.contest_id),
  );

  const feed = buildContestsFeedIcs(
    masterEnabled
      ? (contestsRes.data ?? []).flatMap((c) =>
          c.start_time && !mutedIds.has(c.id)
            ? [
                {
                  id: c.id,
                  name: c.name,
                  startTime: c.start_time,
                  durationSeconds: c.duration_seconds,
                },
              ]
            : [],
        )
      : [],
  );

  return new NextResponse(feed, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    },
  });
}
