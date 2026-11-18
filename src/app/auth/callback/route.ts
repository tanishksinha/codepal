import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sanitizeNextPath } from "@/lib/auth/redirect";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const CallbackQuerySchema = z.object({
  code: z.string().min(1).max(512),
  next: z.string().max(256).optional(),
});

export async function GET(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
  const rateLimit = await checkRouteRateLimit(`auth:callback:${ip}`);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const parsed = CallbackQuerySchema.safeParse({
    code: request.nextUrl.searchParams.get("code") ?? "",
    next: request.nextUrl.searchParams.get("next") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.redirect(new URL("/?error=missing_auth_code", request.url));
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(parsed.data.code);

  if (error) {
    return NextResponse.redirect(new URL("/?error=auth_callback_failed", request.url));
  }

  const destination = sanitizeNextPath(parsed.data.next, "/today");
  return NextResponse.redirect(new URL(destination, request.url));
}
