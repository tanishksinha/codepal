import "server-only";
import { getServerEnv } from "@/env/server";
import type { HackathonMode } from "@/lib/hackathons/deadlines";
import { getProviderSlotLimiter, readBoundedText } from "@/lib/net/provider-limiters";
import { withRetry } from "@/lib/net/retry";
import { CtftimeEventsResponseSchema, type CtftimeEvent } from "./schemas";

const DEFAULT_CTFTIME_BASE = "https://ctftime.org/api/v1";
const CTFTIME_SLOT_INTERVAL_MS = 2_000;
const REQUEST_TIMEOUT_MS = 10_000;

export interface NormalizedOpportunityInput {
  source: "ctftime" | "devpost";
  externalId: string;
  title: string;
  url: string;
  sourceUrl: string;
  mode: HackathonMode;
  location: string | null;
  prizeText: string | null;
  eligibility: string | null;
  startsAt: string | null;
  endsAt: string | null;
  registrationDeadline: string | null;
}

function stripHtmlAndNormalize(raw: string, maxLen: number): string | null {
  const plain = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  return plain.length > maxLen ? `${plain.slice(0, maxLen - 1).trimEnd()}…` : plain;
}

function safeHttpUrl(raw: string | undefined, fallback: string): string {
  const candidate = (raw ?? "").trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.toString().slice(0, 2048);
      }
    } catch {
      // fall through
    }
  }
  return fallback.slice(0, 2048);
}

function toIsoOrNull(raw: string | undefined): string | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export function normalizeCtftimeEvent(event: CtftimeEvent): NormalizedOpportunityInput {
  const sourceUrl = safeHttpUrl(
    event.ctftime_url,
    `https://ctftime.org/event/${String(event.id)}/`,
  );
  const url = safeHttpUrl(event.url, sourceUrl);
  const location = stripHtmlAndNormalize(event.location, 200);
  const prizeText = stripHtmlAndNormalize(event.prizes, 280);
  const eligibility = stripHtmlAndNormalize(event.restrictions, 200);

  return {
    source: "ctftime",
    externalId: String(event.id),
    title: event.title.trim().slice(0, 300),
    url,
    sourceUrl,
    mode: event.onsite ? "offline" : "online",
    location,
    prizeText,
    eligibility,
    startsAt: toIsoOrNull(event.start),
    endsAt: toIsoOrNull(event.finish),
    // CTFtime does not provide a separate registration deadline; leave blank (SPEC §8.4).
    registrationDeadline: null,
  };
}

export interface FetchCtftimeOptions {
  now?: Date;
  horizonDays?: number;
  limit?: number;
  baseUrl?: string;
  skipLimiter?: boolean;
}

/**
 * Fetches upcoming CTFtime events via the official v1 API (SPEC §5).
 * Validated with Zod, bounded to 1 MB, and passed through the shared slot limiter.
 */
export async function fetchUpcomingCtftimeEvents(
  options: FetchCtftimeOptions = {},
): Promise<NormalizedOpportunityInput[]> {
  const now = options.now ?? new Date();
  const horizonDays = options.horizonDays ?? 90;
  const limit = Math.min(100, Math.max(1, options.limit ?? 60));

  const startSec = Math.floor(now.getTime() / 1000);
  const finishSec = startSec + horizonDays * 86_400;

  const base = (options.baseUrl ?? getServerEnv().CTFTIME_API_BASE ?? DEFAULT_CTFTIME_BASE).replace(
    /\/+$/,
    "",
  );
  const endpoint = `${base}/events/?limit=${String(limit)}&start=${String(startSec)}&finish=${String(finishSec)}`;

  const limiter = options.skipLimiter
    ? null
    : getProviderSlotLimiter("ctftime", CTFTIME_SLOT_INTERVAL_MS);

  const rawJson = await withRetry(
    async () => {
      if (limiter) {
        await limiter.acquire();
      }
      const res = await fetch(endpoint, {
        method: "GET",
        headers: {
          "User-Agent": "Cockpit/1.0 (+https://cockpit.local)",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: "no-store",
      });

      if (!res.ok) {
        const err = new Error(`CTFtime API returned HTTP ${String(res.status)}`);
        if (res.status === 429 || res.status >= 500) {
          throw err;
        }
        throw Object.assign(err, { nonRetryable: true });
      }

      const body = await readBoundedText(res);
      return JSON.parse(body) as unknown;
    },
    {
      maxAttempts: 2,
      baseDelayMs: 500,
      isRetryable: (err) => !(err instanceof Error && "nonRetryable" in err),
    },
  );

  const parsed = CtftimeEventsResponseSchema.parse(rawJson);
  return parsed.map(normalizeCtftimeEvent);
}
