import { type NextRequest, NextResponse } from "next/server";
import { getPalettePayload } from "@/lib/db/trio";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`palette:get:ip:${ip}`);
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

  const userLimit = await checkRouteRateLimit(`palette:get:user:${user.id}`);
  if (!userLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("timezone")
    .eq("id", user.id)
    .maybeSingle();

  const payload = await getPalettePayload(supabase, user.id, profile?.timezone ?? "Asia/Kolkata");

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
