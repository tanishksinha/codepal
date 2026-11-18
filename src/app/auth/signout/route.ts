import { type NextRequest, NextResponse } from "next/server";
import { getClientEnv } from "@/env/client";
import { isSameOriginRequest } from "@/lib/auth/redirect";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const env = getClientEnv();
  if (!isSameOriginRequest(request, env.NEXT_PUBLIC_SITE_URL)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
  const rateLimit = await checkRouteRateLimit(`auth:signout:${ip}`);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();

  return NextResponse.redirect(new URL("/", request.url), { status: 303 });
}
