import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Redis } from "@upstash/redis";
import { FakeClock } from "@/lib/net/clock";
import { RedisSlotStore, SlotLimiter } from "@/lib/net/slot-limiter";

const UPSTASH_URL = "http://upstash.msw.local";
const UPSTASH_TOKEN = "test-upstash-token";

let storedNextMs = 0;

const server = setupServer(
  http.post(UPSTASH_URL, async ({ request }) => {
    const auth = request.headers.get("authorization");
    if (auth !== `Bearer ${UPSTASH_TOKEN}`) {
      return HttpResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as unknown[];
    const command = typeof body[0] === "string" ? body[0].toUpperCase() : "";

    if (command === "EVAL") {
      // [EVAL, script, numKeys, key, nowMs, intervalMs, maxWaitMs, ttlMs]
      const nowMs = Number(body[4]);
      const intervalMs = Number(body[5]);
      const maxWaitMs = Number(body[6]);

      const scheduledAt = Math.max(nowMs, storedNextMs);
      const waitMs = scheduledAt - nowMs;
      if (waitMs > maxWaitMs) {
        return HttpResponse.json({ result: [-1, scheduledAt] });
      }
      storedNextMs = scheduledAt + intervalMs;
      return HttpResponse.json({ result: [waitMs, scheduledAt] });
    }

    return HttpResponse.json({ result: "OK" });
  }),
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
});

afterEach(() => {
  storedNextMs = 0;
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

describe("RedisSlotStore with MSW Upstash REST mock", () => {
  it("executes atomic slot reservation over Upstash HTTP REST API", async () => {
    const redis = new Redis({
      url: UPSTASH_URL,
      token: UPSTASH_TOKEN,
      enableAutoPipelining: false,
    });
    const clock = new FakeClock(50_000);
    const store = new RedisSlotStore(redis);
    const limiter = new SlotLimiter({
      key: "cf:msw",
      intervalMs: 2_200,
      maxWaitMs: 10_000,
      clock,
      store,
    });

    const first = await limiter.acquire();
    expect(first).toEqual({ waitedMs: 0, scheduledAt: 50_000 });

    const second = await limiter.acquire();
    expect(second).toEqual({ waitedMs: 2_200, scheduledAt: 52_200 });
  });
});
