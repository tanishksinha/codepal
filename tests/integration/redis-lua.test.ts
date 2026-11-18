import { Redis } from "@upstash/redis";
import { describe, expect, it } from "vitest";
import { RedisSlotStore } from "@/lib/net/slot-limiter";

const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL ?? "http://127.0.0.1:8079";
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN ?? "local-dev-upstash-token";

describe("RedisSlotStore Lua script against real Redis", () => {
  it("assigns non-overlapping 2.2s slots across 6 parallel callers", async () => {
    const redis = new Redis({
      url: UPSTASH_URL,
      token: UPSTASH_TOKEN,
      enableAutoPipelining: false,
    });
    const store = new RedisSlotStore(redis);
    const key = `test:cf:slot:${String(Date.now())}`;
    const nowMs = 1_700_000_000_000;

    const reservations = await Promise.all(
      Array.from({ length: 6 }, () =>
        store.reserveSlot({
          key,
          nowMs,
          intervalMs: 2_200,
          maxWaitMs: 30_000,
        }),
      ),
    );

    const waits = reservations.map((r) => r.waitMs).sort((a, b) => a - b);

    expect(waits).toEqual([0, 2_200, 4_400, 6_600, 8_800, 11_000]);
  });
});
