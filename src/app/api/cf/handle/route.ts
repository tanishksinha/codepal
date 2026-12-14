import { type NextRequest, NextResponse } from "next/server";
import {
  CfHandleNotFoundError,
  CfHandleSchema,
  CfRateLimitedError,
  CfUnavailableError,
} from "@/lib/integrations/codeforces";
import { getCachedCfUserInfo } from "@/lib/integrations/codeforces/server";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

/**
 * Live Codeforces handle validation for onboarding (SPEC section 8.8).
 * Requires a signed-in user in addition to IP + user rate limits (DECISIONS.md D-013).
 */
export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`cf:handle:ip:${ip}`);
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

  const userLimit = await checkRouteRateLimit(`cf:handle:user:${user.id}`);
  if (!userLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const rawHandle = request.nextUrl.searchParams.get("h") ?? "";
  const parsed = CfHandleSchema.safeParse(rawHandle);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Handle must be 3-24 letters, digits, _, . or -." },
      { status: 400 },
    );
  }

  try {
    const res = await getCachedCfUserInfo(parsed.data);
    return NextResponse.json({
      handle: res.value.handle,
      rating: res.value.rating ?? null,
      maxRating: res.value.maxRating ?? null,
      rank: res.value.rank ?? null,
      avatar: res.value.avatar ?? null,
      stale: res.stale,
    });
  } catch (error) {
    if (error instanceof CfHandleNotFoundError) {
      return NextResponse.json({ error: "Handle not found on Codeforces." }, { status: 404 });
    }
    if (error instanceof CfRateLimitedError || error instanceof CfUnavailableError) {
      return NextResponse.json(
        { error: "Codeforces isn't answering right now. Try again in a moment." },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Unable to validate handle." }, { status: 502 });
  }
}
