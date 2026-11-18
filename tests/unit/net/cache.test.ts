import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeClock } from "@/lib/net/clock";
import { getOrFetch, MemoryCacheStore } from "@/lib/net/cache";

const PayloadSchema = z.object({
  contests: z.array(z.string()),
});

describe("getOrFetch cache helper", () => {
  it("fetches on a cold miss and returns fresh cached data on subsequent calls", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const store = new MemoryCacheStore(clock);
    const fetcher = vi.fn().mockResolvedValue({ contests: ["CF #999"] });

    const first = await getOrFetch("cf:contests", {
      freshSeconds: 600,
      staleSeconds: 3600,
      schema: PayloadSchema,
      fetcher,
      store,
      clock,
    });

    expect(first).toEqual({
      value: { contests: ["CF #999"] },
      fetchedAt: 1_700_000_000_000,
      stale: false,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    clock.advance(300_000); // +5 min, still fresh

    const second = await getOrFetch("cf:contests", {
      freshSeconds: 600,
      staleSeconds: 3600,
      schema: PayloadSchema,
      fetcher,
      store,
      clock,
    });

    expect(second).toEqual({
      value: { contests: ["CF #999"] },
      fetchedAt: 1_700_000_000_000,
      stale: false,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("returns stale data with stale: true when the upstream fetcher fails after freshSeconds", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const store = new MemoryCacheStore(clock);

    await getOrFetch("cf:contests", {
      freshSeconds: 60,
      staleSeconds: 3600,
      schema: PayloadSchema,
      fetcher: () => Promise.resolve({ contests: ["CF #999"] }),
      store,
      clock,
    });

    clock.advance(120_000); // +2 min, past freshSeconds (60s) but within staleSeconds (3600s)

    const fallback = await getOrFetch("cf:contests", {
      freshSeconds: 60,
      staleSeconds: 3600,
      schema: PayloadSchema,
      fetcher: () => Promise.reject(new Error("Codeforces 503")),
      store,
      clock,
    });

    expect(fallback).toEqual({
      value: { contests: ["CF #999"] },
      fetchedAt: 1_700_000_000_000,
      stale: true,
    });
  });

  it("treats cached entries that fail zod validation as a cache miss", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const store = new MemoryCacheStore(clock);

    // Seed corrupt payload in store
    await store.set(
      "cf:contests",
      JSON.stringify({
        value: { contests: [12345] },
        fetchedAt: 1_700_000_000_000,
      }),
      3600,
    );

    const fetcher = vi.fn().mockResolvedValue({ contests: ["Valid Contest"] });

    const result = await getOrFetch("cf:contests", {
      freshSeconds: 600,
      staleSeconds: 3600,
      schema: PayloadSchema,
      fetcher,
      store,
      clock,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.value).toEqual({ contests: ["Valid Contest"] });
    expect(result.stale).toBe(false);
  });

  it("coalesces concurrent cache misses via single-flight locking", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const store = new MemoryCacheStore(clock);
    let calls = 0;

    const fetcher = async () => {
      calls += 1;
      await Promise.resolve();
      return { contests: ["Single Flight"] };
    };

    const [a, b, c] = await Promise.all([
      getOrFetch("cf:contests", {
        freshSeconds: 600,
        staleSeconds: 3600,
        schema: PayloadSchema,
        fetcher,
        store,
        clock,
      }),
      getOrFetch("cf:contests", {
        freshSeconds: 600,
        staleSeconds: 3600,
        schema: PayloadSchema,
        fetcher,
        store,
        clock,
      }),
      getOrFetch("cf:contests", {
        freshSeconds: 600,
        staleSeconds: 3600,
        schema: PayloadSchema,
        fetcher,
        store,
        clock,
      }),
    ]);

    expect(calls).toBe(1);
    expect(a.value).toEqual({ contests: ["Single Flight"] });
    expect(b.value).toEqual({ contests: ["Single Flight"] });
    expect(c.value).toEqual({ contests: ["Single Flight"] });
  });
});
