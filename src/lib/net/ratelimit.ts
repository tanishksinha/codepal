import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { getRedis } from "./redis";

let routeLimiter: Ratelimit | null = null;

function getRouteLimiter(): Ratelimit {
  if (!routeLimiter) {
    routeLimiter = new Ratelimit({
      redis: getRedis(),
      limiter: Ratelimit.slidingWindow(30, "60 s"),
      prefix: "ratelimit:route",
      analytics: false,
    });
  }
  return routeLimiter;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  resetMs: number;
}

export async function checkRouteRateLimit(identifier: string): Promise<RateLimitCheckResult> {
  try {
    const result = await getRouteLimiter().limit(identifier);
    return {
      allowed: result.success,
      remaining: result.remaining,
      resetMs: result.reset,
    };
  } catch {
    // If local Redis is not running during an interactive dev session, fail open
    // only in non-production; production enforces Upstash rate limits strictly.
    if (process.env.NODE_ENV !== "production") {
      return { allowed: true, remaining: 30, resetMs: Date.now() + 60_000 };
    }
    throw new Error("Rate limit backend unavailable");
  }
}
