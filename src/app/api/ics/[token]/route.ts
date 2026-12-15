import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { buildPersonalFeedIcs, type IcsDeadline } from "@/lib/ics";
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
 * Returns non-muted upcoming contests plus open deadlines of active hackathon cards with stable UIDs.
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

  const [contestsRes, prefsRes, overridesRes, cardsRes] = await Promise.all([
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
    admin
      .from("hackathon_cards")
      .select("id, title, url")
      .eq("user_id", tokenRow.user_id)
      .neq("status", "archived"),
  ]);

  const activeCards = cardsRes.data ?? [];
  const cardMap = new Map(activeCards.map((c) => [c.id, { title: c.title, url: c.url }]));

  const deadlinesRes =
    activeCards.length > 0
      ? await admin
          .from("card_deadlines")
          .select("id, card_id, kind, label, due_at")
          .in("card_id", [...cardMap.keys()])
          .eq("done", false)
          .order("due_at", { ascending: true })
          .limit(200)
      : { data: [] };

  const deadlines: IcsDeadline[] = (deadlinesRes.data ?? []).flatMap((d) => {
    const parent = cardMap.get(d.card_id);
    if (!parent) return [];
    return [
      {
        id: d.id,
        cardId: d.card_id,
        cardTitle: parent.title,
        cardUrl: parent.url,
        kind: d.kind,
        label: d.label,
        dueAt: d.due_at,
      },
    ];
  });

  const masterEnabled = prefsRes.data?.contest_reminders_enabled ?? true;
  const mutedIds = new Set(
    (overridesRes.data ?? []).filter((r) => !r.enabled).map((r) => r.contest_id),
  );

  const feed = buildPersonalFeedIcs({
    contests: masterEnabled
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
    deadlines,
  });

  return new NextResponse(feed, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, no-cache",
    },
  });
}
