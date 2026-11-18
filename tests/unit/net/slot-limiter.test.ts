import { describe, expect, it } from "vitest";
import { FakeClock } from "@/lib/net/clock";
import { MemorySlotStore, RateLimitQueueFullError, SlotLimiter } from "@/lib/net/slot-limiter";

describe("SlotLimiter", () => {
  it("grants the first slot immediately and spaces subsequent calls by intervalMs", async () => {
    const clock = new FakeClock(1_000_000);
    const store = new MemorySlotStore();
    const limiter = new SlotLimiter({
      key: "cf:global",
      intervalMs: 2_200,
      maxWaitMs: 20_000,
      clock,
      store,
    });

    const first = await limiter.acquire();
    expect(first).toEqual({ waitedMs: 0, scheduledAt: 1_000_000 });
    expect(clock.now()).toBe(1_000_000);

    const second = await limiter.acquire();
    expect(second).toEqual({ waitedMs: 2_200, scheduledAt: 1_002_200 });
    expect(clock.now()).toBe(1_002_200);
  });

  it("assigns strictly ordered 2.2s slots to concurrent callers", async () => {
    const clock = new FakeClock(10_000);
    const store = new MemorySlotStore();
    const limiter = new SlotLimiter({
      key: "cf:global",
      intervalMs: 2_200,
      maxWaitMs: 30_000,
      clock,
      store,
    });

    const results = await Promise.all([
      limiter.acquire(),
      limiter.acquire(),
      limiter.acquire(),
      limiter.acquire(),
    ]);

    expect(results.map((r) => r.scheduledAt)).toEqual([10_000, 12_200, 14_400, 16_600]);
    expect(results.map((r) => r.waitedMs)).toEqual([0, 2_200, 4_400, 6_600]);
  });

  it("throws RateLimitQueueFullError when the wait exceeds maxWaitMs", async () => {
    const clock = new FakeClock(50_000);
    const store = new MemorySlotStore();
    const limiter = new SlotLimiter({
      key: "cf:global",
      intervalMs: 2_200,
      maxWaitMs: 4_000,
      clock,
      store,
    });

    await limiter.acquire(); // 50_000 -> next 52_200
    await limiter.acquire(); // waits 2_200 (<= 4_000) -> next 54_400 (clock stayed at 52_200)
    // Wait: let's test concurrent queue depth exceeding maxWaitMs at the same clock instant!
    const clockAtBurst = new FakeClock(100_000);
    const burstStore = new MemorySlotStore();
    const burstLimiter = new SlotLimiter({
      key: "cf:burst",
      intervalMs: 2_200,
      maxWaitMs: 4_000,
      clock: clockAtBurst,
      store: burstStore,
    });

    const p1 = burstLimiter.acquire(); // wait 0
    const p2 = burstLimiter.acquire(); // wait 2_200
    const p3 = burstLimiter.acquire(); // wait 4_400 > 4_000 -> throws!

    await expect(p1).resolves.toEqual({ waitedMs: 0, scheduledAt: 100_000 });
    await expect(p2).resolves.toEqual({ waitedMs: 2_200, scheduledAt: 102_200 });
    await expect(p3).rejects.toBeInstanceOf(RateLimitQueueFullError);
  });

  it("pushes the next available slot forward when penalize() is called on Call limit exceeded", async () => {
    const clock = new FakeClock(200_000);
    const store = new MemorySlotStore();
    const limiter = new SlotLimiter({
      key: "cf:global",
      intervalMs: 2_200,
      maxWaitMs: 30_000,
      clock,
      store,
    });

    await limiter.acquire(); // scheduled at 200_000, next is 202_200
    await limiter.penalize(5_000); // pushes next to max(202_200, 200_000 + 5_000) = 205_000

    const nextSlot = await limiter.acquire();
    expect(nextSlot).toEqual({
      waitedMs: 5_000,
      scheduledAt: 205_000,
    });
  });
});
