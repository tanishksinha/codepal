import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getServerEnv } from "@/env/server";
import { deriveSourceLabel } from "@/lib/hackathons/deadlines";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { SafeFetchError, safeServerFetch, SsrfBlockedError } from "@/lib/net/ssrf";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { extractPageMetadata } from "@/lib/unfurl/html-meta";

const UnfurlBodySchema = z.object({
  url: z.string().trim().min(1, "Enter a URL to unfurl.").max(2048),
});

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

/**
 * SSRF-guarded OpenGraph link unfurl endpoint (SPEC §§4, 5, 8.4).
 * Blocks private/loopback/link-local IPs & DNS targets, restricts to ports 80/443,
 * accepts only text/html, enforces 5s timeout and 1 MB decoded byte cap.
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const ipLimit = await checkRouteRateLimit(`unfurl:post:ip:${ip}`);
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

  const userLimit = await checkRouteRateLimit(`unfurl:post:user:${user.id}`);
  if (!userLimit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = UnfurlBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid URL." }, { status: 400 });
  }

  const allowOrigin = getServerEnv().UNFURL_ALLOW_ORIGIN;

  try {
    const { finalUrl, html } = await safeServerFetch(parsed.data.url, {
      allowOrigin,
    });
    const meta = extractPageMetadata(html, finalUrl);
    const sourceLabel = deriveSourceLabel("link", finalUrl);

    return NextResponse.json(
      {
        url: parsed.data.url,
        finalUrl,
        title: meta.title,
        description: meta.description,
        image: meta.image,
        siteName: meta.siteName,
        sourceLabel,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      return NextResponse.json({ error: err.message, code: "ssrf_blocked" }, { status: 422 });
    }
    if (err instanceof SafeFetchError) {
      return NextResponse.json(
        { error: err.message, code: "unfurl_failed" },
        { status: err.statusCode },
      );
    }
    return NextResponse.json({ error: "Could not unfurl that URL." }, { status: 422 });
  }
}
