import "server-only";
import { getServerEnv } from "@/env/server";
import { type CacheResult, getOrFetch, RedisCacheStore } from "@/lib/net/cache";
import { getRedis } from "@/lib/net/redis";
import { RedisSlotStore, SlotLimiter } from "@/lib/net/slot-limiter";
import { CF_SLOT_INTERVAL_MS, CodeforcesClient } from "./client";
import {
  type CfRatingChange,
  CfRatingChangeListSchema,
  type CfUser,
  CfUserSchema,
} from "./schemas";

/** Cache durations from SPEC section 5 (in seconds). */
export const CF_CACHE_TTL_SECONDS = {
  contestList: 10 * 60, // 10 minutes
  problemsetProblems: 24 * 60 * 60, // 24 hours
  userInfo: 60 * 60, // 1 hour
  userStatus: 5 * 60, // 5 minutes per user
} as const;

let clientInstance: CodeforcesClient | null = null;
let cacheStoreInstance: RedisCacheStore | null = null;

export function getCodeforcesCacheStore(): RedisCacheStore {
  if (!cacheStoreInstance) {
    cacheStoreInstance = new RedisCacheStore(getRedis());
  }
  return cacheStoreInstance;
}

export function getCodeforcesClient(): CodeforcesClient {
  if (!clientInstance) {
    const env = getServerEnv();
    const limiter = new SlotLimiter({
      key: "cf:global",
      intervalMs: CF_SLOT_INTERVAL_MS,
      maxWaitMs: 30_000,
      store: new RedisSlotStore(getRedis()),
    });
    clientInstance = new CodeforcesClient({
      limiter,
      baseUrl: env.CODEFORCES_API_BASE,
    });
  }
  return clientInstance;
}

/**
 * Fetches `user.info` with the 1-hour Redis cache (SPEC section 5).
 * Handle lookups are case-insensitive on Codeforces.
 */
export function getCachedCfUserInfo(handle: string): Promise<CacheResult<CfUser>> {
  const normalized = handle.trim().toLowerCase();
  const client = getCodeforcesClient();
  return getOrFetch(`cf:user.info:${normalized}`, {
    freshSeconds: CF_CACHE_TTL_SECONDS.userInfo,
    staleSeconds: CF_CACHE_TTL_SECONDS.userInfo * 6,
    schema: CfUserSchema,
    store: getCodeforcesCacheStore(),
    fetcher: () => client.userInfo(handle.trim()),
  });
}

/**
 * Fetches `user.rating` with a 1-hour Redis cache so activity rebuilds do not
 * spend an extra Codeforces API slot right after sync.
 */
export function getCachedCfUserRating(handle: string): Promise<CacheResult<CfRatingChange[]>> {
  const normalized = handle.trim().toLowerCase();
  const client = getCodeforcesClient();
  return getOrFetch(`cf:user.rating:${normalized}`, {
    freshSeconds: CF_CACHE_TTL_SECONDS.userInfo,
    staleSeconds: CF_CACHE_TTL_SECONDS.userInfo * 6,
    schema: CfRatingChangeListSchema,
    store: getCodeforcesCacheStore(),
    fetcher: () => client.userRating(handle.trim()),
  });
}

/**
 * Freshness markers in Redis for large tables stored in Postgres (cf_contests, cf_problems).
 * Avoids serializing multi-MB payloads into Upstash Redis while preserving exact section 5 TTLs.
 */
export async function isSharedCacheFresh(
  kind: "contests" | "problems",
  ttlSeconds: number,
): Promise<boolean> {
  try {
    const raw = await getCodeforcesCacheStore().get(`cf:shared:fresh:${kind}`);
    if (!raw) return false;
    const fetchedAt = Number(raw);
    if (!Number.isFinite(fetchedAt)) return false;
    return Date.now() - fetchedAt < ttlSeconds * 1000;
  } catch {
    return false;
  }
}

export async function markSharedCacheFresh(
  kind: "contests" | "problems",
  ttlSeconds: number,
): Promise<void> {
  try {
    await getCodeforcesCacheStore().set(`cf:shared:fresh:${kind}`, String(Date.now()), ttlSeconds);
  } catch {
    // Non-fatal: Postgres rows are already persisted.
  }
}
