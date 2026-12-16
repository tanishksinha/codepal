import type * as NextServer from "next/server";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryCacheStore } from "@/lib/net/cache";

interface FakeSyncRow {
  user_id: string;
  source: string;
  status: "idle" | "running" | "error";
  cursor: unknown;
  lease_until: string | null;
  last_synced_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
}

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001";

const state = vi.hoisted(() => ({
  scheduledAfter: [] as Array<() => Promise<void> | void>,
  syncRow: null as FakeSyncRow | null,
  contestsFresh: false,
  cache: null as MemoryCacheStore | null,
  cfClientCalls: 0,
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof NextServer>();
  return {
    ...actual,
    after: (cb: () => Promise<void> | void) => {
      state.scheduledAfter.push(cb);
    },
  };
});

vi.mock("@/env/client", () => ({
  getClientEnv: () => ({
    NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  }),
}));

vi.mock("@/lib/net/ratelimit", () => ({
  checkRouteRateLimit: vi.fn(() =>
    Promise.resolve({
      allowed: true,
      remaining: 59,
      resetMs: Date.now() + 60_000,
    }),
  ),
}));

vi.mock("@/lib/integrations/codeforces/server", () => ({
  CF_CACHE_TTL_SECONDS: {
    contestList: 600,
    problemsetProblems: 86_400,
    userInfo: 3_600,
    userStatus: 300,
  },
  getCodeforcesCacheStore: () => {
    if (!state.cache) state.cache = new MemoryCacheStore();
    return state.cache;
  },
  isSharedCacheFresh: vi.fn(() => Promise.resolve(state.contestsFresh)),
  markSharedCacheFresh: vi.fn(() => Promise.resolve(undefined)),
  getCachedCfUserInfo: vi.fn(() =>
    Promise.resolve({
      value: {
        rating: 1500,
        maxRating: 1600,
        rank: "specialist",
        avatar: "https://example.com/a.jpg",
      },
      cached: true,
    }),
  ),
  getCachedCfUserRating: vi.fn(() =>
    Promise.resolve({
      value: [],
      cached: true,
    }),
  ),
  getCodeforcesClient: () => ({
    contestList: vi.fn(() => {
      state.cfClientCalls += 1;
      return Promise.resolve([]);
    }),
    problemsetProblems: vi.fn(() => {
      state.cfClientCalls += 1;
      return Promise.resolve({ problems: [], problemStatistics: [] });
    }),
    userRating: vi.fn(() => {
      state.cfClientCalls += 1;
      return Promise.resolve([]);
    }),
    userStatus: vi.fn(() => {
      state.cfClientCalls += 1;
      return Promise.resolve([]);
    }),
  }),
}));

vi.mock("@/lib/db/trio", () => ({
  reconcileUserDailyTrio: vi.fn(() => Promise.resolve(undefined)),
}));

vi.mock("@/lib/db/activity", () => ({
  rebuildCodeforcesActivity: vi.fn(() => Promise.resolve(0)),
}));

vi.mock("@/lib/sync/github", () => ({
  syncGithubActivityForUser: vi.fn(() =>
    Promise.resolve({ outcome: "skipped_no_username", upserted: 0, errorCode: null }),
  ),
}));

function buildFakeSupabase() {
  const from = (table: string) => {
    if (table === "sync_state") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: state.syncRow ? { ...state.syncRow } : null,
                  error: null,
                }),
            }),
          }),
        }),
        upsert: (row: Partial<FakeSyncRow>) => {
          const prev = state.syncRow;
          state.syncRow = {
            user_id: row.user_id ?? prev?.user_id ?? TEST_USER_ID,
            source: row.source ?? prev?.source ?? "codeforces",
            status: row.status ?? prev?.status ?? "idle",
            cursor: row.cursor !== undefined ? row.cursor : (prev?.cursor ?? {}),
            lease_until:
              row.lease_until !== undefined ? row.lease_until : (prev?.lease_until ?? null),
            last_synced_at:
              row.last_synced_at !== undefined
                ? row.last_synced_at
                : (prev?.last_synced_at ?? null),
            last_success_at:
              row.last_success_at !== undefined
                ? row.last_success_at
                : (prev?.last_success_at ?? null),
            last_error: row.last_error !== undefined ? row.last_error : (prev?.last_error ?? null),
          };
          return Promise.resolve({ data: null, error: null });
        },
      };
    }

    if (table === "profiles") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: {
                  cf_handle: null,
                  default_rating: 1200,
                },
                error: null,
              }),
          }),
        }),
        update: () => ({
          eq: () => Promise.resolve({ data: null, error: null }),
        }),
      };
    }

    if (table === "cf_submissions") {
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: () => Promise.resolve({ data: null, error: null }),
              }),
            }),
          }),
        }),
      };
    }

    if (table === "cf_contests") {
      return {
        select: () => Promise.resolve({ count: 1, error: null }),
        upsert: () => Promise.resolve({ data: null, error: null }),
      };
    }

    throw new Error(`Unexpected table in test mock: ${table}`);
  };

  return {
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: TEST_USER_ID } }, error: null }),
    },
    from,
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => Promise.resolve(buildFakeSupabase()),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => buildFakeSupabase(),
}));

import { GET, POST } from "@/app/api/sync/route";

function makePostRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost:3000/api/sync", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

function makeGetRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/sync", { method: "GET" });
}

describe("POST /api/sync synchronous lease acquisition", () => {
  beforeEach(() => {
    state.scheduledAfter = [];
    state.contestsFresh = false;
    state.cache = new MemoryCacheStore();
    state.cfClientCalls = 0;
    state.syncRow = {
      user_id: TEST_USER_ID,
      source: "codeforces",
      status: "idle",
      cursor: {
        step: "done",
        handle: null,
        from: 1,
        fetched: 0,
        stopAtId: null,
        newestSeenId: null,
      },
      lease_until: null,
      last_synced_at: "2026-12-15T00:00:00.000Z",
      last_success_at: "2026-12-15T00:00:00.000Z",
      last_error: null,
    };
  });

  it("writes status='running' and a live lease BEFORE returning 202, and runs slice work only in after()", async () => {
    const postRes = await POST(makePostRequest({ mode: "manual" }));
    expect(postRes.status).toBe(202);
    expect(await postRes.json()).toEqual({ accepted: true, status: "running" });

    // Before after() executes: sync_state MUST already be running with a live lease,
    // and no Codeforces API call should have happened yet.
    expect(state.syncRow?.status).toBe("running");
    expect(state.syncRow?.lease_until).not.toBeNull();
    expect(new Date(state.syncRow?.lease_until ?? 0).getTime()).toBeGreaterThan(Date.now());
    expect(state.cfClientCalls).toBe(0);
    expect(state.scheduledAfter).toHaveLength(1);

    // A client polling GET /api/sync immediately after 202 sees 'running', never stale 'idle',
    // and does NOT schedule a duplicate resume because the lease is live.
    const getRes = await GET(makeGetRequest());
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as { status: string; lastSyncedAt: string | null };
    expect(getData.status).toBe("running");
    expect(state.scheduledAfter).toHaveLength(1);

    // A concurrent lazy POST while leased returns 202 without scheduling a duplicate slice.
    const secondPost = await POST(makePostRequest({ mode: "lazy" }));
    expect(secondPost.status).toBe(202);
    expect(state.scheduledAfter).toHaveLength(1);

    // Now run the deferred after() callback and verify it completes cleanly and advances last_synced_at.
    const prevLastSyncedAt = state.syncRow?.last_synced_at;
    const cb = state.scheduledAfter[0];
    expect(cb).toBeDefined();
    await cb?.();

    expect(state.cfClientCalls).toBeGreaterThan(0);
    expect(state.syncRow?.status).toBe("idle");
    expect(state.syncRow?.lease_until).toBeNull();
    expect(state.syncRow?.last_synced_at).not.toBe(prevLastSyncedAt);
  });

  it("returns 200 fresh without acquiring a lease or scheduling after() on fresh lazy sync", async () => {
    state.contestsFresh = true;
    const recentIso = new Date(Date.now() - 30_000).toISOString();
    if (state.syncRow) {
      state.syncRow.last_synced_at = recentIso;
      state.syncRow.last_success_at = recentIso;
    }

    const res = await POST(makePostRequest({ mode: "lazy" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      accepted: false,
      status: "fresh",
      lastSyncedAt: recentIso,
    });
    expect(state.syncRow?.status).toBe("idle");
    expect(state.syncRow?.lease_until).toBeNull();
    expect(state.scheduledAfter).toHaveLength(0);
  });

  it("acquires the lease synchronously when GET /api/sync resumes an expired running slice", async () => {
    if (state.syncRow) {
      state.syncRow.status = "running";
      state.syncRow.lease_until = new Date(Date.now() - 10_000).toISOString();
      state.syncRow.cursor = {
        step: "contests",
        handle: null,
        from: 1,
        fetched: 0,
        stopAtId: null,
        newestSeenId: null,
      };
    }

    const firstGet = await GET(makeGetRequest());
    expect(firstGet.status).toBe(200);
    expect(state.scheduledAfter).toHaveLength(1);
    expect(new Date(state.syncRow?.lease_until ?? 0).getTime()).toBeGreaterThan(Date.now());

    // A second immediate GET sees the newly acquired live lease and does not schedule a duplicate resume.
    const secondGet = await GET(makeGetRequest());
    expect(secondGet.status).toBe(200);
    expect(state.scheduledAfter).toHaveLength(1);
  });
});
