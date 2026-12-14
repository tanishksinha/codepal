import fs from "node:fs";
import path from "node:path";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CodeforcesContestSource } from "@/lib/contests/source";
import {
  CF_CALL_LIMIT_BACKOFF_MS,
  CF_SLOT_INTERVAL_MS,
  CfApiError,
  CfHandleNotFoundError,
  CfHandleSchema,
  CfRateLimitedError,
  CfUnavailableError,
  CodeforcesClient,
} from "@/lib/integrations/codeforces";
import { getOrFetch, MemoryCacheStore } from "@/lib/net/cache";
import { FakeClock } from "@/lib/net/clock";
import { MemorySlotStore, SlotLimiter } from "@/lib/net/slot-limiter";
import { CfUserSchema } from "@/lib/integrations/codeforces/schemas";

const FIXTURES_DIR = path.resolve(import.meta.dirname, "../../fixtures/codeforces");
const BASE = "https://cf.test/api";

function loadFixture(name: string): JsonBodyType {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8")) as JsonBodyType;
}

const contestListFixture = loadFixture("contest.list.json");
const problemsetFixture = loadFixture("problemset.problems.json");
const userInfoFixture = loadFixture("user.info.json");
const userInfoNotFoundFixture = loadFixture("user.info.not-found.json");
const userStatusFixture = loadFixture("user.status.json");
const userRatingFixture = loadFixture("user.rating.json");
const callLimitFixture = loadFixture("call-limit-exceeded.json");

const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

function createClient(clock: FakeClock, maxAttempts = 4) {
  const limiter = new SlotLimiter({
    key: "cf:test",
    intervalMs: CF_SLOT_INTERVAL_MS,
    maxWaitMs: 60_000,
    store: new MemorySlotStore(),
    clock,
  });
  return new CodeforcesClient({
    limiter,
    baseUrl: BASE,
    clock,
    maxAttempts,
  });
}

describe("CodeforcesClient (real API fixtures + MSW)", () => {
  it("parses all five real endpoint fixtures cleanly with zod", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock);

    server.use(
      http.get(`${BASE}/contest.list`, ({ request }) => {
        expect(new URL(request.url).searchParams.get("gym")).toBe("false");
        return HttpResponse.json(contestListFixture);
      }),
      http.get(`${BASE}/problemset.problems`, () => HttpResponse.json(problemsetFixture)),
      http.get(`${BASE}/user.info`, () => HttpResponse.json(userInfoFixture)),
      http.get(`${BASE}/user.status`, () => HttpResponse.json(userStatusFixture)),
      http.get(`${BASE}/user.rating`, () => HttpResponse.json(userRatingFixture)),
    );

    const contests = await client.contestList();
    expect(contests.length).toBeGreaterThan(0);
    expect(contests.some((c) => c.phase === "BEFORE")).toBe(true);
    expect(contests.some((c) => c.phase === "FINISHED")).toBe(true);

    const problemset = await client.problemsetProblems();
    expect(problemset.problems.length).toBeGreaterThan(0);
    expect(problemset.problems.some((p) => p.rating === undefined)).toBe(true);

    const user = await client.userInfo("tourist");
    expect(user.handle).toBe("tourist");
    expect(user.rating).toBeGreaterThan(0);

    const submissions = await client.userStatus("tourist", 1, 30);
    expect(submissions.length).toBe(30);

    const ratings = await client.userRating("tourist");
    expect(ratings.length).toBeGreaterThan(0);
  });

  it("enforces at least 2200 ms between every outbound call via SlotLimiter", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock);
    const callTimes: number[] = [];

    server.use(
      http.get(`${BASE}/user.info`, () => {
        callTimes.push(clock.now());
        return HttpResponse.json(userInfoFixture);
      }),
    );

    await client.userInfo("tourist");
    await client.userInfo("tourist");
    await client.userInfo("tourist");

    expect(callTimes).toHaveLength(3);
    const [t0, t1, t2] = callTimes;
    expect(t0).toBeDefined();
    expect(t1).toBeDefined();
    expect(t2).toBeDefined();
    if (t0 !== undefined && t1 !== undefined && t2 !== undefined) {
      expect(t1 - t0).toBeGreaterThanOrEqual(CF_SLOT_INTERVAL_MS);
      expect(t2 - t1).toBeGreaterThanOrEqual(CF_SLOT_INTERVAL_MS);
    }
  });

  it("penalizes the limiter and retries on Call limit exceeded", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock, 3);
    const callTimes: number[] = [];
    let count = 0;

    server.use(
      http.get(`${BASE}/contest.list`, () => {
        count += 1;
        callTimes.push(clock.now());
        if (count === 1) {
          return HttpResponse.json(callLimitFixture, { status: 400 });
        }
        return HttpResponse.json(contestListFixture);
      }),
    );

    const contests = await client.contestList();
    expect(contests.length).toBeGreaterThan(0);
    expect(callTimes).toHaveLength(2);
    const [first, second] = callTimes;
    if (first !== undefined && second !== undefined) {
      expect(second - first).toBeGreaterThanOrEqual(CF_CALL_LIMIT_BACKOFF_MS);
    }
  });

  it("throws CfRateLimitedError when Call limit exceeded persists past maxAttempts", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock, 2);

    server.use(
      http.get(`${BASE}/contest.list`, () => HttpResponse.json(callLimitFixture, { status: 400 })),
    );

    await expect(client.contestList()).rejects.toBeInstanceOf(CfRateLimitedError);
  });

  it("throws CfHandleNotFoundError immediately without retrying on unknown handle", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock, 3);
    let hits = 0;

    server.use(
      http.get(`${BASE}/user.info`, () => {
        hits += 1;
        return HttpResponse.json(userInfoNotFoundFixture, { status: 400 });
      }),
    );

    await expect(client.userInfo("this_handle_does_not_exist_zz9")).rejects.toBeInstanceOf(
      CfHandleNotFoundError,
    );
    expect(hits).toBe(1);
  });

  it("throws CfUnavailableError on HTML maintenance page or 503", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock, 2);

    server.use(
      http.get(
        `${BASE}/contest.list`,
        () => new HttpResponse("<html>502 Bad Gateway</html>", { status: 502 }),
      ),
    );

    await expect(client.contestList()).rejects.toBeInstanceOf(CfUnavailableError);
  });

  it("throws CfApiError when response shape fails zod validation", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock, 1);

    server.use(
      http.get(`${BASE}/user.info`, () => HttpResponse.json({ status: "OK", result: "not-array" })),
    );

    await expect(client.userInfo("tourist")).rejects.toBeInstanceOf(CfApiError);
  });

  it("serves cached user.info without making a second API call within 1 hour", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock);
    const cache = new MemoryCacheStore(clock);
    let hits = 0;

    server.use(
      http.get(`${BASE}/user.info`, () => {
        hits += 1;
        return HttpResponse.json(userInfoFixture);
      }),
    );

    const first = await getOrFetch("cf:user.info:tourist", {
      freshSeconds: 3600,
      schema: CfUserSchema,
      store: cache,
      clock,
      fetcher: () => client.userInfo("tourist"),
    });
    clock.advance(30 * 60 * 1000);
    const second = await getOrFetch("cf:user.info:tourist", {
      freshSeconds: 3600,
      schema: CfUserSchema,
      store: cache,
      clock,
      fetcher: () => client.userInfo("tourist"),
    });

    expect(hits).toBe(1);
    expect(first.value.handle).toBe("tourist");
    expect(second.value.handle).toBe("tourist");
    expect(second.stale).toBe(false);
  });

  it("CodeforcesContestSource returns upcoming BEFORE contests sorted soonest first", async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const client = createClient(clock);
    const source = new CodeforcesContestSource(client);

    server.use(http.get(`${BASE}/contest.list`, () => HttpResponse.json(contestListFixture)));

    const upcoming = await source.fetchUpcoming();
    expect(upcoming.length).toBeGreaterThan(0);
    for (let i = 1; i < upcoming.length; i += 1) {
      const prev = upcoming[i - 1];
      const curr = upcoming[i];
      if (prev && curr) {
        expect(prev.startsAtIso <= curr.startsAtIso).toBe(true);
      }
    }
    expect(upcoming[0]?.source).toBe("codeforces");
    expect(upcoming[0]?.url).toMatch(/^https:\/\/codeforces\.com\/contests\/\d+$/);
  });

  it("validates Codeforces handle format", () => {
    expect(CfHandleSchema.safeParse("tourist").success).toBe(true);
    expect(CfHandleSchema.safeParse("a_b-c.9").success).toBe(true);
    expect(CfHandleSchema.safeParse("ab").success).toBe(false);
    expect(CfHandleSchema.safeParse("bad handle").success).toBe(false);
    expect(CfHandleSchema.safeParse("bad;handle").success).toBe(false);
  });
});
