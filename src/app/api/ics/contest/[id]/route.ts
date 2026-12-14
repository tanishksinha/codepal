import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { buildContestIcs } from "@/lib/ics";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ContestIdSchema = z.coerce.number().int().positive();

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`ics:contest:ip:${ip}`);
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

  const { id: rawId } = await context.params;
  const parsedId = ContestIdSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json({ error: "Invalid contest id" }, { status: 400 });
  }

  const { data: contest } = await supabase
    .from("cf_contests")
    .select("id, name, start_time, duration_seconds")
    .eq("id", parsedId.data)
    .maybeSingle();

  if (!contest || !contest.start_time) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }

  const ics = buildContestIcs({
    id: contest.id,
    name: contest.name,
    startTime: contest.start_time,
    durationSeconds: contest.duration_seconds,
  });

  return new NextResponse(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="cf-${String(contest.id)}.ics"`,
      "Cache-Control": "private, max-age=300",
    },
  });
}
