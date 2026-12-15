import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDiscoverOpportunities, syncSharedOpportunities } from "@/lib/db/hackathons";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { getRedis } from "@/lib/net/redis";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const RefreshBodySchema = z
  .object({
    force: z.boolean().optional(),
  })
  .optional();

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`opportunities:refresh:ip:${ip}`);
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

  const userLimit = await checkRouteRateLimit(`opportunities:refresh:user:${user.id}`);
  if (!userLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let force = false;
  try {
    const body = (await request.json()) as unknown;
    const parsed = RefreshBodySchema.safeParse(body);
    if (parsed.success && parsed.data?.force) {
      // Polite 60-second cooldown on forced manual refreshes
      const cooldownKey = "opportunities:manual:cooldown";
      const inCooldown = await getRedis()
        .get<string>(cooldownKey)
        .catch(() => null);
      if (!inCooldown) {
        force = true;
        await getRedis()
          .set(cooldownKey, "1", { ex: 60 })
          .catch(() => undefined);
      }
    }
  } catch {
    // Empty body is valid for lazy refresh
  }

  const { sources } = await syncSharedOpportunities(force);
  const opportunities = await getDiscoverOpportunities(supabase);

  return NextResponse.json(
    { ok: true, sources, opportunities },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
