import "server-only";
import { getServerEnv } from "@/env/server";
import type { NormalizedOpportunityInput } from "@/lib/integrations/ctftime/client";
import { getProviderSlotLimiter, readBoundedText } from "@/lib/net/provider-limiters";
import { DevpostHackathonsResponseSchema, type DevpostHackathon } from "./schemas";

const DEFAULT_DEVPOST_BASE = "https://devpost.com";
const DEVPOST_SLOT_INTERVAL_MS = 5_000; // SPEC §5: one request per 5 seconds
const REQUEST_TIMEOUT_MS = 8_000;

function stripHtmlTags(raw: string): string | null {
  const cleaned = raw
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, 280) : null;
}

/**
 * Checks whether `robots.txt` permits fetching `/api/hackathons` for `User-agent: *`.
 */
export function isDevpostApiAllowedByRobots(robotsTxt: string): boolean {
  const lines = robotsTxt.split(/\r?\n/);
  let inWildcardSection = false;
  for (const rawLine of lines) {
    const line = rawLine.split("#")[0]?.trim() ?? "";
    if (!line) continue;
    const [rawKey, ...rest] = line.split(":");
    const key = (rawKey ?? "").trim().toLowerCase();
    const val = rest.join(":").trim();
    if (key === "user-agent") {
      inWildcardSection = val === "*";
    } else if (inWildcardSection && key === "disallow") {
      if (val === "/" || val === "/api" || val === "/api/" || val === "/api/hackathons") {
        return false;
      }
    }
  }
  return true;
}

export function normalizeDevpostHackathon(item: DevpostHackathon): NormalizedOpportunityInput {
  const locText = item.displayed_location?.location.trim() ?? "";
  const isOnline = !locText || locText.toLowerCase() === "online";
  const url = item.url.trim().slice(0, 2048);

  return {
    source: "devpost",
    externalId: String(item.id),
    title: item.title.trim().slice(0, 300),
    url,
    sourceUrl: url,
    mode: isOnline ? "online" : "offline",
    location: isOnline ? null : locText.slice(0, 200),
    prizeText: stripHtmlTags(item.prize_amount),
    eligibility: item.invite_only
      ? (item.eligibility_requirement_invite_only_description?.trim().slice(0, 200) ??
        "Invite only")
      : null,
    // Devpost's JSON list gives human date strings without exact UTC timestamps; never invent times.
    startsAt: null,
    endsAt: null,
    registrationDeadline: null,
  };
}

export interface FetchDevpostOptions {
  baseUrl?: string;
  skipLimiter?: boolean;
}

/**
 * Optional, best-effort Devpost adapter behind `FEATURE_OPPORTUNITIES_DEVPOST=true` (SPEC §5).
 * Respects robots.txt, enforces 1 req / 5 s, never scrapes HTML, and throws cleanly on failure
 * so callers isolate it without blocking CTFtime.
 */
export async function fetchUpcomingDevpostHackathons(
  options: FetchDevpostOptions = {},
): Promise<NormalizedOpportunityInput[]> {
  const base = (options.baseUrl ?? getServerEnv().DEVPOST_API_BASE ?? DEFAULT_DEVPOST_BASE).replace(
    /\/+$/,
    "",
  );
  const limiter = options.skipLimiter
    ? null
    : getProviderSlotLimiter("devpost", DEVPOST_SLOT_INTERVAL_MS);

  if (limiter) await limiter.acquire();
  const robotsRes = await fetch(`${base}/robots.txt`, {
    headers: { "User-Agent": "Cockpit/1.0 (+https://cockpit.local)" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!robotsRes.ok) {
    throw new Error(`Devpost robots.txt returned HTTP ${String(robotsRes.status)}`);
  }
  const robotsText = await readBoundedText(robotsRes);
  if (!isDevpostApiAllowedByRobots(robotsText)) {
    throw new Error("Devpost robots.txt disallows /api/hackathons");
  }

  if (limiter) await limiter.acquire();
  const apiRes = await fetch(`${base}/api/hackathons?status[]=open&status[]=upcoming&page=1`, {
    headers: {
      "User-Agent": "Cockpit/1.0 (+https://cockpit.local)",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!apiRes.ok) {
    throw new Error(`Devpost API returned HTTP ${String(apiRes.status)}`);
  }
  const rawBody = await readBoundedText(apiRes);
  const parsed = DevpostHackathonsResponseSchema.parse(JSON.parse(rawBody) as unknown);
  return parsed.hackathons.map(normalizeDevpostHackathon);
}
