import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { getRedis } from "./redis";

const WINDOW_LIMIT = 60;
const WINDOW_MS = 60_000;

// Standard Redis 7+ Lua fallback for local Docker Redis (stock Redis does not support
// Upstash Cloud's proprietary `#!lua flags=allow-key-locking` shebang used by @upstash/ratelimit).
const OSS_REDIS_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

let routeLimiter: Ratelimit | null = null;

function getRouteLimiter(): Ratelimit {
  if (!routeLimiter) {
    routeLimiter = new Ratelimit({
      redis: getRedis(),
      limiter: Ratelimit.slidingWindow(WINDOW_LIMIT, "60 s"),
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

async function checkOssRedisWindow(identifier: string): Promise<RateLimitCheckResult> {
  const key = `ratelimit:route:${identifier}`;
  const [count, ttlMs] = await getRedis().eval<[number], [number, number]>(
    OSS_REDIS_WINDOW_LUA,
    [key],
    [WINDOW_MS],
  );
  return {
    allowed: count <= WINDOW_LIMIT,
    remaining: Math.max(0, WINDOW_LIMIT - count),
    resetMs: Date.now() + ttlMs,
  };
}

export async function checkRouteRateLimit(identifier: string): Promise<RateLimitCheckResult> {
  try {
    const result = await getRouteLimiter().limit(identifier);
    return {
      allowed: result.success,
      remaining: result.remaining,
      resetMs: result.reset,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("allow-key-locking")) {
      return checkOssRedisWindow(identifier);
    }

    // If local Redis is not running during an interactive dev session, fail open
    // only in non-production; production enforces Upstash rate limits strictly.
    if (process.env.NODE_ENV !== "production") {
      return { allowed: true, remaining: WINDOW_LIMIT, resetMs: Date.now() + WINDOW_MS };
    }
    throw new Error("Rate limit backend unavailable");
  }
}

const tightLimiters = new Map<string, Ratelimit>();

function getTightLimiter(limit: number, windowSeconds: number): Ratelimit {
  const key = `${String(limit)}:${String(windowSeconds)}`;
  let existing = tightLimiters.get(key);
  if (!existing) {
    const duration = `${String(windowSeconds)} s` as `${number} s`;
    existing = new Ratelimit({
      redis: getRedis(),
      limiter: Ratelimit.slidingWindow(limit, duration),
      prefix: `ratelimit:tight:${key}`,
      analytics: false,
    });
    tightLimiters.set(key, existing);
  }
  return existing;
}

/**
 * Tighter per-identifier sliding window rate limiter for sensitive endpoints
 * such as data export and account deletion.
 */
export async function checkTightRateLimit(
  identifier: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitCheckResult> {
  const windowMs = windowSeconds * 1000;
  try {
    const result = await getTightLimiter(limit, windowSeconds).limit(identifier);
    return {
      allowed: result.success,
      remaining: result.remaining,
      resetMs: result.reset,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("allow-key-locking")) {
      const key = `ratelimit:tight:${String(limit)}:${String(windowSeconds)}:${identifier}`;
      const [count, ttlMs] = await getRedis().eval<[number], [number, number]>(
        OSS_REDIS_WINDOW_LUA,
        [key],
        [windowMs],
      );
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        resetMs: Date.now() + ttlMs,
      };
    }

    if (process.env.NODE_ENV !== "production") {
      return { allowed: true, remaining: limit, resetMs: Date.now() + windowMs };
    }
    throw new Error("Rate limit backend unavailable");
  }
}
