import type { Redis } from "@upstash/redis";
import { type Clock, systemClock } from "./clock";

export interface ReserveSlotInput {
  key: string;
  nowMs: number;
  intervalMs: number;
  maxWaitMs: number;
}

export interface ReserveSlotResult {
  waitMs: number;
  scheduledAt: number;
}

export interface SlotStore {
  reserveSlot(input: ReserveSlotInput): Promise<ReserveSlotResult>;
  penalize(key: string, nowMs: number, backoffMs: number): Promise<number>;
}

export class RateLimitQueueFullError extends Error {
  readonly waitMs: number;
  readonly maxWaitMs: number;

  constructor(key: string, waitMs: number, maxWaitMs: number) {
    super(
      `Rate limit queue for "${key}" exceeded maxWaitMs (${String(waitMs)}ms > ${String(maxWaitMs)}ms)`,
    );
    this.name = "RateLimitQueueFullError";
    this.waitMs = waitMs;
    this.maxWaitMs = maxWaitMs;
  }
}

const RESERVE_SLOT_LUA = `
local stored = tonumber(redis.call('GET', KEYS[1]) or '0')
local now = tonumber(ARGV[1])
local interval = tonumber(ARGV[2])
local maxWait = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])
local scheduled = math.max(now, stored)
local wait = scheduled - now
if wait > maxWait then
  return {-1, scheduled}
end
local nextSlot = scheduled + interval
redis.call('SET', KEYS[1], tostring(nextSlot), 'PX', ttl)
return {wait, scheduled}
`;

const PENALIZE_SLOT_LUA = `
local stored = tonumber(redis.call('GET', KEYS[1]) or '0')
local now = tonumber(ARGV[1])
local backoff = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local nextSlot = math.max(stored, now + backoff)
redis.call('SET', KEYS[1], tostring(nextSlot), 'PX', ttl)
return nextSlot
`;

export class RedisSlotStore implements SlotStore {
  private readonly redis: Redis;

  constructor(redis: Redis) {
    this.redis = redis;
  }

  async reserveSlot(input: ReserveSlotInput): Promise<ReserveSlotResult> {
    const ttlMs = Math.max(input.maxWaitMs + input.intervalMs * 2, 60_000);
    const raw = await this.redis.eval<[number, number, number, number], [number, number]>(
      RESERVE_SLOT_LUA,
      [input.key],
      [input.nowMs, input.intervalMs, input.maxWaitMs, ttlMs],
    );

    const [waitMs, scheduledAt] = raw;
    return { waitMs, scheduledAt };
  }

  async penalize(key: string, nowMs: number, backoffMs: number): Promise<number> {
    const ttlMs = Math.max(backoffMs * 2, 60_000);
    const nextSlot = await this.redis.eval<[number, number, number], number>(
      PENALIZE_SLOT_LUA,
      [key],
      [nowMs, backoffMs, ttlMs],
    );
    return nextSlot;
  }
}

export class MemorySlotStore implements SlotStore {
  private readonly slots = new Map<string, number>();

  reserveSlot(input: ReserveSlotInput): Promise<ReserveSlotResult> {
    const stored = this.slots.get(input.key) ?? 0;
    const scheduledAt = Math.max(input.nowMs, stored);
    const waitMs = scheduledAt - input.nowMs;

    if (waitMs > input.maxWaitMs) {
      return Promise.resolve({ waitMs: -1, scheduledAt });
    }

    this.slots.set(input.key, scheduledAt + input.intervalMs);
    return Promise.resolve({ waitMs, scheduledAt });
  }

  penalize(key: string, nowMs: number, backoffMs: number): Promise<number> {
    const stored = this.slots.get(key) ?? 0;
    const nextSlot = Math.max(stored, nowMs + backoffMs);
    this.slots.set(key, nextSlot);
    return Promise.resolve(nextSlot);
  }
}

export interface SlotLimiterOptions {
  key: string;
  intervalMs: number;
  maxWaitMs?: number;
  store: SlotStore;
  clock?: Clock;
}

export class SlotLimiter {
  private readonly key: string;
  private readonly intervalMs: number;
  private readonly maxWaitMs: number;
  private readonly store: SlotStore;
  private readonly clock: Clock;

  constructor(options: SlotLimiterOptions) {
    this.key = options.key;
    this.intervalMs = options.intervalMs;
    this.maxWaitMs = options.maxWaitMs ?? 25_000;
    this.store = options.store;
    this.clock = options.clock ?? systemClock;
  }

  async acquire(): Promise<{ waitedMs: number; scheduledAt: number }> {
    const nowMs = this.clock.now();
    const { waitMs, scheduledAt } = await this.store.reserveSlot({
      key: this.key,
      nowMs,
      intervalMs: this.intervalMs,
      maxWaitMs: this.maxWaitMs,
    });

    if (waitMs < 0) {
      throw new RateLimitQueueFullError(this.key, scheduledAt - nowMs, this.maxWaitMs);
    }

    if (waitMs > 0) {
      await this.clock.sleep(waitMs);
    }

    return { waitedMs: waitMs, scheduledAt };
  }

  async penalize(backoffMs: number): Promise<number> {
    return this.store.penalize(this.key, this.clock.now(), backoffMs);
  }
}
