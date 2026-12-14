import { describe, expect, it } from "vitest";
import {
  formatSyncProgressLine,
  INITIAL_SYNC_CURSOR,
  nextSyncCursor,
  parseSyncCursor,
} from "@/lib/sync/state-machine";

describe("resumable sync state machine", () => {
  it("transitions through contests -> user -> problems -> submissions -> done", () => {
    const start = INITIAL_SYNC_CURSOR("tourist", null);
    expect(start.step).toBe("contests");

    const afterContests = nextSyncCursor(start, { kind: "contests_done", contestCount: 45 });
    expect(afterContests.step).toBe("user");

    const afterUser = nextSyncCursor(afterContests, { kind: "user_done" });
    expect(afterUser.step).toBe("problems");

    const afterProblems = nextSyncCursor(afterUser, { kind: "problems_done", problemCount: 11000 });
    expect(afterProblems.step).toBe("submissions");
    expect(afterProblems.from).toBe(1);

    const afterPage1 = nextSyncCursor(afterProblems, {
      kind: "submissions_page",
      receivedCount: 500,
      pageSize: 500,
      reachedStopId: false,
      newestSeenId: 400_000,
    });
    expect(afterPage1.step).toBe("submissions");
    expect(afterPage1.from).toBe(501);
    expect(afterPage1.fetched).toBe(500);
    expect(formatSyncProgressLine(afterPage1)).toBe("fetching submissions 500 …");

    const afterPage2 = nextSyncCursor(afterPage1, {
      kind: "submissions_page",
      receivedCount: 120,
      pageSize: 500,
      reachedStopId: false,
      newestSeenId: 400_000,
    });
    expect(afterPage2.step).toBe("done");
    expect(afterPage2.fetched).toBe(620);
    expect(formatSyncProgressLine(afterPage2)).toBe("fetching submissions 620 / 620");
  });

  it("stops early on incremental sync when stopAtId is reached", () => {
    const start = { ...INITIAL_SYNC_CURSOR("tourist", 399_000), step: "submissions" as const };
    const afterPage = nextSyncCursor(start, {
      kind: "submissions_page",
      receivedCount: 500,
      pageSize: 500,
      reachedStopId: true,
      newestSeenId: 400_100,
    });
    expect(afterPage.step).toBe("done");
  });

  it("skips user/submissions when handle is null", () => {
    const start = INITIAL_SYNC_CURSOR(null, null);
    const afterContests = nextSyncCursor(start, { kind: "contests_done", contestCount: 40 });
    expect(afterContests.step).toBe("done");
  });

  it("parses unknown JSON safely", () => {
    expect(parseSyncCursor(null)).toBeNull();
    expect(parseSyncCursor({ bad: true })).toBeNull();
    const valid = INITIAL_SYNC_CURSOR("tourist", null);
    expect(parseSyncCursor(valid)).toEqual(valid);
  });
});
