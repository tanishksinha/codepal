import { describe, expect, it } from "vitest";
import {
  computeUpsolvePriority,
  formatSourceBanner,
  isUpsolveItemVisible,
  planHandleChange,
  reconcileUpsolveQueue,
  resolveEffectiveRating,
  selectUpsolveCandidates,
  type UpsolveContest,
  type UpsolveExistingItem,
  type UpsolveProblem,
  type UpsolveSettings,
  type UpsolveSubmission,
} from "@/lib/upsolve";

const NOW = new Date("2026-12-14T12:00:00.000Z");

const BASE_SETTINGS: UpsolveSettings = {
  upsolveWindow: 300,
  upsolveHistoryDays: 90,
  includeVirtual: false,
  defaultRating: 1200,
};

function makeContest(overrides: Partial<UpsolveContest> = {}): UpsolveContest {
  return {
    id: 2100,
    name: "Codeforces Round 1000 (Div. 2)",
    phase: "FINISHED",
    startTime: "2026-12-10T14:35:00.000Z",
    durationSeconds: 7200,
    ...overrides,
  };
}

function makeProblem(overrides: Partial<UpsolveProblem> = {}): UpsolveProblem {
  return {
    contestId: 2100,
    index: "C",
    name: "Sample Problem",
    rating: 1600,
    tags: ["dp"],
    ...overrides,
  };
}

function makeSub(overrides: Partial<UpsolveSubmission> = {}): UpsolveSubmission {
  return {
    submissionId: 1001,
    contestId: 2100,
    problemIndex: "A",
    problemName: "Easy A",
    verdict: "OK",
    participantType: "CONTESTANT",
    isTeam: false,
    submittedAt: "2026-12-10T14:45:00.000Z",
    ...overrides,
  };
}

describe("upsolve pure logic (SPEC section 8.2)", () => {
  it("handles user with no contests / no submissions cleanly", () => {
    const candidates = selectUpsolveCandidates({
      submissions: [],
      contests: [makeContest()],
      problems: [makeProblem()],
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });
    expect(candidates).toEqual([]);

    const plan = reconcileUpsolveQueue({
      existing: [],
      candidates,
      submissions: [],
      contests: [makeContest()],
      problems: [makeProblem()],
      currentRating: 1500,
      settings: BASE_SETTINGS,
    });
    expect(plan).toEqual({ inserts: [], updates: [], autoSolves: [], removals: [] });
  });

  it("keeps problems with missing rating (unrated) and assigns neutral closeness", () => {
    const contest = makeContest({ id: 2101 });
    const unrated = makeProblem({ contestId: 2101, index: "C", name: "Unrated C", rating: null });
    const tooHard = makeProblem({ contestId: 2101, index: "F", name: "Hard F", rating: 2400 });
    const solvedA = makeProblem({ contestId: 2101, index: "A", name: "Easy A", rating: 800 });

    const candidates = selectUpsolveCandidates({
      submissions: [makeSub({ contestId: 2101, problemIndex: "A", verdict: "OK" })],
      contests: [contest],
      problems: [solvedA, unrated, tooHard],
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });

    expect(candidates.map((c) => c.problemIndex)).toEqual(["C"]);
    expect(candidates[0]?.attemptVerdict).toBeNull();
    expect(Number.isFinite(candidates[0]?.priority)).toBe(true);
  });

  it("handles rating assigned after the contest: updates priority and removes untouched out-of-window items", () => {
    const contest = makeContest({ id: 2102 });
    const pC = makeProblem({ contestId: 2102, index: "C", rating: 1600 }); // in window (<= 1800)
    const pD = makeProblem({ contestId: 2102, index: "D", rating: 2200 }); // now out of window!
    const pE = makeProblem({ contestId: 2102, index: "E", rating: 2300 }); // out of window, but has notes!

    const existing: UpsolveExistingItem[] = [
      {
        id: "id-c",
        contestId: 2102,
        problemIndex: "C",
        status: "pending",
        attemptVerdict: null,
        priority: 0.1,
        notes: "",
      },
      {
        id: "id-d",
        contestId: 2102,
        problemIndex: "D",
        status: "pending",
        attemptVerdict: null,
        priority: 0.4,
        notes: "",
      },
      {
        id: "id-e",
        contestId: 2102,
        problemIndex: "E",
        status: "pending",
        attemptVerdict: null,
        priority: 0.4,
        notes: "Try binary search on answer",
      },
    ];

    const subs = [makeSub({ contestId: 2102, problemIndex: "A", verdict: "OK" })];
    const candidates = selectUpsolveCandidates({
      submissions: subs,
      contests: [contest],
      problems: [makeProblem({ contestId: 2102, index: "A", rating: 800 }), pC, pD, pE],
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });

    const plan = reconcileUpsolveQueue({
      existing,
      candidates,
      submissions: subs,
      contests: [contest],
      problems: [pC, pD, pE],
      currentRating: 1500,
      settings: BASE_SETTINGS,
    });

    expect(plan.inserts).toEqual([]);
    expect(plan.updates.some((u) => u.id === "id-c")).toBe(true);
    expect(plan.removals).toEqual(["id-d"]); // untouched out-of-window removed, noted id-e kept
  });

  it("handles combined-division contests and parallel Div.1/Div.2 twin problems without duplicates", () => {
    const startTime = "2026-12-08T14:35:00.000Z";
    const div2 = makeContest({ id: 2110, name: "Codeforces Round 1010 (Div. 2)", startTime });
    const div1 = makeContest({ id: 2111, name: "Codeforces Round 1010 (Div. 1)", startTime });
    const combined = makeContest({
      id: 2112,
      name: "Codeforces Round 1011 (Div. 1 + Div. 2)",
      startTime: "2026-12-09T14:35:00.000Z",
    });

    const problems: UpsolveProblem[] = [
      makeProblem({ contestId: 2110, index: "A", name: "Warmup", rating: 900 }),
      makeProblem({ contestId: 2110, index: "C", name: "Shared Twin", rating: 1600 }),
      makeProblem({ contestId: 2110, index: "D", name: "Second Twin", rating: 1700 }),
      makeProblem({ contestId: 2111, index: "A", name: "Shared Twin", rating: 1600 }),
      makeProblem({ contestId: 2111, index: "B", name: "Second Twin", rating: 1700 }),
      makeProblem({ contestId: 2112, index: "A", name: "Comb A", rating: 1000 }),
      makeProblem({ contestId: 2112, index: "B", name: "Comb B", rating: 1600 }),
      makeProblem({ contestId: 2112, index: "F", name: "Comb F", rating: 2800 }),
    ];

    // User competed in Div 2 (2110), solved A, solved "Shared Twin" later in Div 1 (2111 A) in practice,
    // and competed in combined round (2112), solving A.
    const subs: UpsolveSubmission[] = [
      makeSub({ submissionId: 1, contestId: 2110, problemIndex: "A", problemName: "Warmup" }),
      makeSub({
        submissionId: 2,
        contestId: 2111,
        problemIndex: "A",
        problemName: "Shared Twin",
        verdict: "OK",
        participantType: "PRACTICE",
        submittedAt: "2026-12-09T10:00:00.000Z",
      }),
      makeSub({ submissionId: 3, contestId: 2112, problemIndex: "A", problemName: "Comb A" }),
    ];

    const candidates = selectUpsolveCandidates({
      submissions: subs,
      contests: [div2, div1, combined],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });

    // Shared Twin (2110 C) must be excluded because its Div 1 twin (2111 A) was solved!
    // Second Twin (2110 D) and Comb B (2112 B) should be queued; Comb F (2800) excluded by window.
    expect(candidates.map((c) => `${c.contestId}:${c.problemIndex}`).sort()).toEqual([
      "2110:D",
      "2112:B",
    ]);
  });

  it("deduplicates duplicate submission rows cleanly", () => {
    const contest = makeContest({ id: 2120 });
    const problems = [
      makeProblem({ contestId: 2120, index: "A", rating: 1000 }),
      makeProblem({ contestId: 2120, index: "B", rating: 1500 }),
    ];
    const subA = makeSub({ submissionId: 500, contestId: 2120, problemIndex: "A", verdict: "OK" });
    const subBWa = makeSub({
      submissionId: 501,
      contestId: 2120,
      problemIndex: "B",
      verdict: "WRONG_ANSWER",
      submittedAt: "2026-12-10T15:00:00.000Z",
    });

    const single = selectUpsolveCandidates({
      submissions: [subA, subBWa],
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });

    const duplicated = selectUpsolveCandidates({
      submissions: [subA, subA, subBWa, subBWa],
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });

    expect(duplicated).toEqual(single);
  });

  it("excludes problems solved in PRACTICE before the contest ended", () => {
    const contest = makeContest({
      id: 2130,
      startTime: "2026-12-10T14:35:00.000Z",
      durationSeconds: 7200,
    });
    const problems = [
      makeProblem({ contestId: 2130, index: "A", rating: 1000 }),
      makeProblem({ contestId: 2130, index: "B", rating: 1400 }),
    ];
    const subs = [
      makeSub({ submissionId: 10, contestId: 2130, problemIndex: "A", verdict: "OK" }),
      makeSub({
        submissionId: 11,
        contestId: 2130,
        problemIndex: "B",
        verdict: "OK",
        participantType: "PRACTICE",
        submittedAt: "2026-12-10T15:30:00.000Z", // before 16:35 end
      }),
    ];

    const candidates = selectUpsolveCandidates({
      submissions: subs,
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });

    expect(candidates).toEqual([]);
  });

  it("ignores team contest submissions for participation and attempt verdicts", () => {
    const teamContest = makeContest({ id: 2140, name: "ICPC Regional" });
    const soloContest = makeContest({ id: 2141, name: "Solo Round" });
    const problems = [
      makeProblem({ contestId: 2140, index: "A", rating: 1400 }),
      makeProblem({ contestId: 2140, index: "B", rating: 1500 }),
      makeProblem({ contestId: 2141, index: "A", rating: 1000 }),
      makeProblem({ contestId: 2141, index: "B", rating: 1500 }),
    ];
    const subs = [
      makeSub({
        submissionId: 20,
        contestId: 2140,
        problemIndex: "A",
        verdict: "OK",
        isTeam: true,
      }),
      makeSub({
        submissionId: 21,
        contestId: 2141,
        problemIndex: "A",
        verdict: "OK",
        isTeam: false,
      }),
      makeSub({
        submissionId: 22,
        contestId: 2141,
        problemIndex: "B",
        verdict: "WRONG_ANSWER",
        isTeam: true,
      }),
    ];

    const candidates = selectUpsolveCandidates({
      submissions: subs,
      contests: [teamContest, soloContest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });

    expect(candidates.map((c) => `${c.contestId}:${c.problemIndex}`)).toEqual(["2141:B"]);
    expect(candidates[0]?.attemptVerdict).toBeNull();
  });

  it("respects includeVirtual, OUT_OF_COMPETITION, history window, and FINISHED phase", () => {
    const virtualContest = makeContest({ id: 2150, startTime: "2026-12-06T14:35:00.000Z" });
    const oocContest = makeContest({ id: 2151, startTime: "2026-12-07T14:35:00.000Z" });
    const oldContest = makeContest({ id: 2152, startTime: "2026-01-01T10:00:00.000Z" });
    const runningContest = makeContest({
      id: 2153,
      phase: "CODING",
      startTime: "2026-12-14T11:30:00.000Z",
    });

    const problems = [
      makeProblem({ contestId: 2150, index: "A", name: "Virtual A", rating: 1500 }),
      makeProblem({ contestId: 2151, index: "A", name: "OOC A", rating: 1500 }),
      makeProblem({ contestId: 2152, index: "A", name: "Old A", rating: 1500 }),
      makeProblem({ contestId: 2153, index: "A", name: "Live A", rating: 1500 }),
    ];
    const subs = [
      makeSub({
        submissionId: 30,
        contestId: 2150,
        problemIndex: "A",
        verdict: "WRONG_ANSWER",
        participantType: "VIRTUAL",
      }),
      makeSub({
        submissionId: 31,
        contestId: 2151,
        problemIndex: "A",
        verdict: "TIME_LIMIT_EXCEEDED",
        participantType: "OUT_OF_COMPETITION",
      }),
      makeSub({ submissionId: 32, contestId: 2152, problemIndex: "A", verdict: "WRONG_ANSWER" }),
      makeSub({ submissionId: 33, contestId: 2153, problemIndex: "A", verdict: "WRONG_ANSWER" }),
    ];

    const withoutVirtual = selectUpsolveCandidates({
      submissions: subs,
      contests: [virtualContest, oocContest, oldContest, runningContest],
      problems,
      currentRating: 1500,
      settings: { ...BASE_SETTINGS, includeVirtual: false },
      now: NOW,
    });
    expect(withoutVirtual.map((c) => c.contestId)).toEqual([2151]);

    const withVirtual = selectUpsolveCandidates({
      submissions: subs,
      contests: [virtualContest, oocContest, oldContest, runningContest],
      problems,
      currentRating: 1500,
      settings: { ...BASE_SETTINGS, includeVirtual: true },
      now: NOW,
    });
    expect(withVirtual.map((c) => c.contestId).sort()).toEqual([2150, 2151]);
  });

  it("ranks priority by rating closeness (+100 target), WA/TLE attempt bonus, and 21-day half-life age penalty", () => {
    const sweetSpot = computeUpsolvePriority({
      problemRating: 1600,
      currentRating: 1500,
      attemptVerdict: null,
      ageDays: 2,
    });
    const farRating = computeUpsolvePriority({
      problemRating: 1200,
      currentRating: 1500,
      attemptVerdict: null,
      ageDays: 2,
    });
    const withWaBonus = computeUpsolvePriority({
      problemRating: 1600,
      currentRating: 1500,
      attemptVerdict: "WRONG_ANSWER",
      ageDays: 2,
    });
    const withTleBonus = computeUpsolvePriority({
      problemRating: 1600,
      currentRating: 1500,
      attemptVerdict: "TIME_LIMIT_EXCEEDED",
      ageDays: 2,
    });
    const older = computeUpsolvePriority({
      problemRating: 1600,
      currentRating: 1500,
      attemptVerdict: null,
      ageDays: 42,
    });

    expect(sweetSpot).toBeGreaterThan(farRating);
    expect(withWaBonus).toBeGreaterThan(sweetSpot);
    expect(withTleBonus).toBeCloseTo(withWaBonus, 6);
    expect(sweetSpot).toBeGreaterThan(older);
  });

  it("is idempotent across repeated syncs and auto-solves with the FIRST OK submission time", () => {
    const contest = makeContest({ id: 2160 });
    const problems = [
      makeProblem({ contestId: 2160, index: "A", rating: 1000 }),
      makeProblem({ contestId: 2160, index: "B", rating: 1600 }),
    ];
    const initialSubs = [
      makeSub({ submissionId: 40, contestId: 2160, problemIndex: "A", verdict: "OK" }),
      makeSub({
        submissionId: 41,
        contestId: 2160,
        problemIndex: "B",
        verdict: "WRONG_ANSWER",
        submittedAt: "2026-12-10T15:10:00.000Z",
      }),
    ];

    const firstCandidates = selectUpsolveCandidates({
      submissions: initialSubs,
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });
    const firstPlan = reconcileUpsolveQueue({
      existing: [],
      candidates: firstCandidates,
      submissions: initialSubs,
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
    });
    expect(firstPlan.inserts).toHaveLength(1);
    expect(firstPlan.inserts[0]?.attemptVerdict).toBe("WRONG_ANSWER");

    const stored: UpsolveExistingItem[] = firstPlan.inserts.map((ins, i) => ({
      id: `item-${String(i)}`,
      contestId: ins.contestId,
      problemIndex: ins.problemIndex,
      status: "pending",
      attemptVerdict: ins.attemptVerdict,
      priority: ins.priority,
      notes: "",
    }));

    // Second run with same data adds nothing
    const secondPlan = reconcileUpsolveQueue({
      existing: stored,
      candidates: firstCandidates,
      submissions: initialSubs,
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
    });
    expect(secondPlan.inserts).toEqual([]);
    expect(secondPlan.autoSolves).toEqual([]);

    // User later solves B twice in practice -> solvedAt must be the FIRST OK timestamp
    const firstOkTime = "2026-12-12T08:00:00.000Z";
    const secondOkTime = "2026-12-13T09:00:00.000Z";
    const afterSolveSubs = [
      ...initialSubs,
      makeSub({
        submissionId: 43,
        contestId: 2160,
        problemIndex: "B",
        verdict: "OK",
        participantType: "PRACTICE",
        submittedAt: secondOkTime,
      }),
      makeSub({
        submissionId: 42,
        contestId: 2160,
        problemIndex: "B",
        verdict: "OK",
        participantType: "PRACTICE",
        submittedAt: firstOkTime,
      }),
    ];
    const thirdCandidates = selectUpsolveCandidates({
      submissions: afterSolveSubs,
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
      now: NOW,
    });
    const thirdPlan = reconcileUpsolveQueue({
      existing: stored,
      candidates: thirdCandidates,
      submissions: afterSolveSubs,
      contests: [contest],
      problems,
      currentRating: 1500,
      settings: BASE_SETTINGS,
    });
    expect(thirdPlan.inserts).toEqual([]);
    expect(thirdPlan.autoSolves).toEqual([{ id: "item-0", solvedAt: firstOkTime }]);
  });

  it("formats the section 12 source error banner in the user's timezone", () => {
    // 08:35 UTC = 14:05 Asia/Kolkata (+05:30)
    const bannerIst = formatSourceBanner("2026-12-14T08:35:00.000Z", "Asia/Kolkata");
    expect(bannerIst).toBe("Codeforces isn't answering. Showing data from 14:05. Retrying.");

    const bannerNy = formatSourceBanner("2026-12-14T19:05:00.000Z", "America/New_York");
    expect(bannerNy).toBe("Codeforces isn't answering. Showing data from 14:05. Retrying.");

    const noPriorSync = formatSourceBanner(null, "Asia/Kolkata");
    expect(noPriorSync).toContain("Codeforces isn't answering.");
  });

  it("plans handle changes and detects unchanged handles case-insensitively", () => {
    expect(planHandleChange("Tourist", "tourist")).toEqual({ shouldReset: false });
    expect(planHandleChange(null, null)).toEqual({ shouldReset: false });
    expect(planHandleChange("old_handle", "new_handle")).toEqual({
      shouldReset: true,
      clearSubmissions: true,
      clearNonSolvedUpsolve: true,
      resetSyncState: true,
    });
    expect(planHandleChange("old_handle", null)).toEqual({
      shouldReset: true,
      clearSubmissions: true,
      clearNonSolvedUpsolve: true,
      resetSyncState: true,
    });
  });

  it("wakes snoozed items once snoozedUntil passes and resolves effective rating", () => {
    expect(isUpsolveItemVisible("pending", null, NOW)).toBe(true);
    expect(isUpsolveItemVisible("snoozed", "2026-12-15T00:00:00.000Z", NOW)).toBe(false);
    expect(isUpsolveItemVisible("snoozed", "2026-12-14T11:59:59.000Z", NOW)).toBe(true);
    expect(isUpsolveItemVisible("solved", null, NOW)).toBe(false);
    expect(isUpsolveItemVisible("dismissed", null, NOW)).toBe(false);

    expect(resolveEffectiveRating(1720, 1680, 1200)).toBe(1720);
    expect(resolveEffectiveRating(null, 1680, 1200)).toBe(1680);
    expect(resolveEffectiveRating(null, null, 1200)).toBe(1200);
  });
});
