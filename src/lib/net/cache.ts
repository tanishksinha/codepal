import type { Redis } from "@upstash/redis";
import { z } from "zod";
import { type Clock, systemClock } from "./clock";

export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  acquireLock(key: string, ttlMs: number): Promise<boolean>;
  releaseLock(key: string): Promise<void>;
}

export class RedisCacheStore implements CacheStore {
  private readonly redis: Redis;

  constructor(redis: Redis) {
    this.redis = redis;
  }

  async get(key: string): Promise<string | null> {
    const raw = await this.redis.get<unknown>(key);
    if (raw === null || raw === undefined) return null;
    return typeof raw === "string" ? raw : JSON.stringify(raw);
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, { ex: ttlSeconds });
  }

  async acquireLock(key: string, ttlMs: number): Promise<boolean> {
    const res = await this.redis.set(key, "1", { nx: true, px: ttlMs });
    return res === "OK";
  }

  async releaseLock(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

export class MemoryCacheStore implements CacheStore {
  private readonly entries = new Map<string, { value: string; expiresAtMs: number }>();
  private readonly locks = new Map<string, number>();
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  get(key: string): Promise<string | null> {
    const entry = this.entries.get(key);
    if (!entry) return Promise.resolve(null);
    if (this.clock.now() >= entry.expiresAtMs) {
      this.entries.delete(key);
      return Promise.resolve(null);
    }
    return Promise.resolve(entry.value);
  }

  set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.entries.set(key, {
      value,
      expiresAtMs: this.clock.now() + ttlSeconds * 1000,
    });
    return Promise.resolve();
  }

  acquireLock(key: string, ttlMs: number): Promise<boolean> {
    const now = this.clock.now();
    const existingExpiry = this.locks.get(key);
    if (existingExpiry !== undefined && now < existingExpiry) {
      return Promise.resolve(false);
    }
    this.locks.set(key, now + ttlMs);
    return Promise.resolve(true);
  }

  releaseLock(key: string): Promise<void> {
    this.locks.delete(key);
    return Promise.resolve();
  }
}

const EnvelopeSchema = z.object({
  value: z.unknown(),
  fetchedAt: z.number(),
});

export interface GetOrFetchOptions<T> {
  freshSeconds: number;
  staleSeconds?: number;
  schema: z.ZodType<T>;
  fetcher: () => Promise<T>;
  store: CacheStore;
  clock?: Clock;
}

export interface CacheResult<T> {
  value: T;
  fetchedAt: number;
  stale: boolean;
}

const inFlightByKey = new Map<string, Promise<unknown>>();

function readValidEnvelope<T>(
  raw: string | null,
  schema: z.ZodType<T>,
): { value: T; fetchedAt: number } | null {
  if (!raw) return null;
  try {
    const parsedJson: unknown = JSON.parse(raw);
    const env = EnvelopeSchema.safeParse(parsedJson);
    if (!env.success) return null;
    const validated = schema.safeParse(env.data.value);
    if (!validated.success) return null;
    return { value: validated.data, fetchedAt: env.data.fetchedAt };
  } catch {
    return null;
  }
}

export async function getOrFetch<T>(
  key: string,
  options: GetOrFetchOptions<T>,
): Promise<CacheResult<T>> {
  const clock = options.clock ?? systemClock;
  const staleSeconds = Math.max(
    options.staleSeconds ?? options.freshSeconds * 6,
    options.freshSeconds,
  );
  const nowMs = clock.now();

  const existingRaw = await options.store.get(key);
  const existing = readValidEnvelope(existingRaw, options.schema);

  if (existing && nowMs - existing.fetchedAt < options.freshSeconds * 1000) {
    return {
      value: existing.value,
      fetchedAt: existing.fetchedAt,
      stale: false,
    };
  }

  const inflight = inFlightByKey.get(key) as Promise<CacheResult<T>> | undefined;
  if (inflight) {
    return inflight;
  }

  const task = (async (): Promise<CacheResult<T>> => {
    const lockKey = `lock:${key}`;
    const hasLock = await options.store.acquireLock(lockKey, 10_000);

    if (!hasLock) {
      await clock.sleep(50);
      const afterWait = readValidEnvelope(await options.store.get(key), options.schema);
      if (afterWait) {
        return {
          value: afterWait.value,
          fetchedAt: afterWait.fetchedAt,
          stale: clock.now() - afterWait.fetchedAt >= options.freshSeconds * 1000,
        };
      }
    }

    try {
      const freshValue = options.schema.parse(await options.fetcher());
      const fetchedAt = clock.now();
      const payload = JSON.stringify({ value: freshValue, fetchedAt });
      await options.store.set(key, payload, staleSeconds);
      return { value: freshValue, fetchedAt, stale: false };
    } catch (error) {
      if (existing) {
        return {
          value: existing.value,
          fetchedAt: existing.fetchedAt,
          stale: true,
        };
      }
      throw error;
    } finally {
      if (hasLock) {
        await options.store.releaseLock(lockKey);
      }
    }
  })();

  inFlightByKey.set(key, task);
  try {
    return await task;
  } finally {
    inFlightByKey.delete(key);
  }
}
