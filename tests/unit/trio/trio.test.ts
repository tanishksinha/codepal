import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDailyTrio,
  findTrioAutoCompletions,
  getLocalDayString,
  getPreviousDayString,
  getTrioRatingRange,
  isTrioComplete,
  resolveTrioRatingBase,
  swapTrioSlot,
  type TrioCfProblem,
  type TrioCsesProblem,
  type TrioSlotState,
} from "@/lib/trio";

interface RawCfProblemset {
  result: {
    problems: Array<{
      contestId?: number;
      index: string;
      name: string;
      rating?: number;
      tags: string[];
    }>;
  };
}

const FIXTURE_PROBLEMS: TrioCfProblem[] = (() => {
  const raw = JSON.parse(
    fs.readFileSync(
      path.resolve(import.meta.dirname, "../../fixtures/codeforces/problemset.problems.json"),
      "utf8",
    ),
  ) as RawCfProblemset;
  return raw.result.problems
    .filter((p): p is typeof p & { contestId: number } => p.contestId !== undefined)
    .map((p) => ({
      contestId: p.contestId,
      index: p.index,
      name: p.name,
      rating: p.rating ?? null,
      tags: p.tags,
    }));
})();

const SAMPLE_CSES: TrioCsesProblem[] = [
  { taskId: 1068, title: "Weird Algorithm", category: "Introductory Problems", sortOrder: 1 },
  { taskId: 1083, title: "Missing Number", category: "Introductory Problems", sortOrder: 2 },
  { taskId: 1069, title: "Repetitions", category: "Introductory Problems", sortOrder: 3 },
  { taskId: 1094, title: "Increasing Array", category: "Introductory Problems", sortOrder: 4 },
];

describe("src/lib/trio rating bands and 800 floor", () => {
  it("rounds current rating down to nearest 100 and falls back to defaultRating", () => {
    expect(resolveTrioRatingBase(1620, 1200)).toBe(1600);
    expect(resolveTrioRatingBase(1599, 1200)).toBe(1500);
    expect(resolveTrioRatingBase(null, 1200)).toBe(1200);
    expect(resolveTrioRatingBase(undefined, 1350)).toBe(1300);
    expect(resolveTrioRatingBase(650, 1200)).toBe(800);
  });

  it("never targets a rating below 800 for warm-up or stretch", () => {
    expect(getTrioRatingRange(1600, "warmup")).toEqual({ min: 1300, max: 1400 });
    expect(getTrioRatingRange(1600, "stretch")).toEqual({ min: 1700, max: 1800 });

    // r = 1000 -> r-300 = 700, r-200 = 800 => clamped to [800, 800]
    expect(getTrioRatingRange(1000, "warmup")).toEqual({ min: 800, max: 800 });
    expect(getTrioRatingRange(1000, "stretch")).toEqual({ min: 1100, max: 1200 });

    // r = 900 -> r-300 = 600, r-200 = 700 => clamped to [800, 800]
    expect(getTrioRatingRange(900, "warmup")).toEqual({ min: 800, max: 800 });
    expect(getTrioRatingRange(900, "stretch")).toEqual({ min: 1000, max: 1100 });

    // r = 800 -> [800, 800] and [900, 1000]
    expect(getTrioRatingRange(800, "warmup")).toEqual({ min: 800, max: 800 });
    expect(getTrioRatingRange(800, "stretch")).toEqual({ min: 900, max: 1000 });
  });
});

describe("src/lib/trio local day helpers", () => {
  it("computes local day strings across timezone boundaries", () => {
    // 2026-12-14 19:00 UTC is 2026-12-15 00:30 in Asia/Kolkata and 2026-12-14 14:00 in America/New_York
    const instant = new Date("2026-12-14T19:00:00.000Z");
    expect(getLocalDayString(instant, "Asia/Kolkata")).toBe("2026-12-15");
    expect(getLocalDayString(instant, "America/New_York")).toBe("2026-12-14");
  });

  it("computes previous calendar day across month, year, and leap-year boundaries", () => {
    expect(getPreviousDayString("2026-12-15")).toBe("2026-12-14");
    expect(getPreviousDayString("2026-01-01")).toBe("2025-12-31");
    expect(getPreviousDayString("2024-03-01")).toBe("2024-02-29");
    expect(getPreviousDayString("2026-03-01")).toBe("2026-02-28");
  });
});

describe("src/lib/trio deterministic selection", () => {
  it("returns the exact same trio for the same userId and day regardless of input array order", () => {
    const first = buildDailyTrio({
      userId: "user-123",
      day: "2026-12-14",
      cfRating: 1620,
      defaultRating: 1200,
      cfProblems: FIXTURE_PROBLEMS,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(),
    });

    const reversedProblems = [...FIXTURE_PROBLEMS].reverse();
    const reversedCses = [...SAMPLE_CSES].reverse();

    const second = buildDailyTrio({
      userId: "user-123",
      day: "2026-12-14",
      cfRating: 1620,
      defaultRating: 1200,
      cfProblems: reversedProblems,
      csesProblems: reversedCses,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(),
    });

    expect(first).toEqual(second);
    expect(first.warmup).not.toBeNull();
    expect(first.stretch).not.toBeNull();
    expect(first.cses).not.toBeNull();
    if (first.warmup?.kind === "codeforces") {
      expect(first.warmup.rating).toBeGreaterThanOrEqual(1300);
      expect(first.warmup.rating).toBeLessThanOrEqual(1400);
    }
    if (first.stretch?.kind === "codeforces") {
      expect(first.stretch.rating).toBeGreaterThanOrEqual(1700);
      expect(first.stretch.rating).toBeLessThanOrEqual(1800);
    }
    expect(first.cses).toEqual({
      kind: "cses",
      taskId: 1068,
      title: "Weird Algorithm",
      category: "Introductory Problems",
      sortOrder: 1,
    });
  });

  it("produces different selections across different days or users", () => {
    const day1 = buildDailyTrio({
      userId: "user-123",
      day: "2026-12-14",
      cfRating: 1620,
      defaultRating: 1200,
      cfProblems: FIXTURE_PROBLEMS,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(),
    });

    const seenWarmups = new Set<string>();
    for (let d = 14; d <= 20; d += 1) {
      const res = buildDailyTrio({
        userId: "user-123",
        day: `2026-12-${String(d)}`,
        cfRating: 1620,
        defaultRating: 1200,
        cfProblems: FIXTURE_PROBLEMS,
        csesProblems: SAMPLE_CSES,
        solvedProblemKeys: new Set(),
        queuedProblemKeys: new Set(),
        completedCsesTaskIds: new Set(),
        yesterdayTags: new Set(),
      });
      if (res.warmup?.kind === "codeforces") {
        seenWarmups.add(`${String(res.warmup.contestId)}:${res.warmup.index}`);
      }
    }

    expect(day1.warmup).not.toBeNull();
    expect(seenWarmups.size).toBeGreaterThan(1);
  });

  it("enforces the 800 rating floor when user rating is low (e.g. 900)", () => {
    const synthetic: TrioCfProblem[] = [
      { contestId: 100, index: "A", name: "Too Low", rating: 700, tags: ["math"] },
      { contestId: 101, index: "A", name: "Unrated", rating: null, tags: ["math"] },
      { contestId: 102, index: "A", name: "Floor 800", rating: 800, tags: ["greedy"] },
      { contestId: 103, index: "B", name: "Stretch 1000", rating: 1000, tags: ["dp"] },
    ];

    const trio = buildDailyTrio({
      userId: "u1",
      day: "2026-12-14",
      cfRating: 900,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(),
    });

    expect(trio.warmup).toMatchObject({ kind: "codeforces", contestId: 102, rating: 800 });
    expect(trio.stretch).toMatchObject({ kind: "codeforces", contestId: 103, rating: 1000 });
  });

  it("excludes all solved problems and all upsolve-queued problems", () => {
    const synthetic: TrioCfProblem[] = [
      { contestId: 200, index: "A", name: "Solved Warmup", rating: 1300, tags: ["math"] },
      { contestId: 201, index: "A", name: "Queued Warmup", rating: 1400, tags: ["greedy"] },
      { contestId: 202, index: "A", name: "Eligible Warmup", rating: 1300, tags: ["strings"] },
      { contestId: 203, index: "C", name: "Solved Stretch", rating: 1700, tags: ["dp"] },
      { contestId: 204, index: "C", name: "Queued Stretch", rating: 1800, tags: ["graphs"] },
      { contestId: 205, index: "C", name: "Eligible Stretch", rating: 1800, tags: ["trees"] },
    ];

    const trio = buildDailyTrio({
      userId: "u1",
      day: "2026-12-14",
      cfRating: 1600,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(["200:A", "203:C"]),
      queuedProblemKeys: new Set(["201:A", "204:C"]),
      completedCsesTaskIds: new Set([1068, 1083]),
      yesterdayTags: new Set(),
    });

    expect(trio.warmup).toMatchObject({ contestId: 202, index: "A" });
    expect(trio.stretch).toMatchObject({ contestId: 205, index: "C" });
    expect(trio.cses).toMatchObject({ taskId: 1069, title: "Repetitions", sortOrder: 3 });
  });

  it("enforces the no-repeat-tag rule against yesterday's tags when alternatives exist", () => {
    const synthetic: TrioCfProblem[] = [
      { contestId: 300, index: "A", name: "Repeats DP", rating: 1300, tags: ["dp", "math"] },
      { contestId: 301, index: "A", name: "Repeats Greedy", rating: 1400, tags: ["greedy"] },
      { contestId: 302, index: "A", name: "Fresh Tag", rating: 1300, tags: ["binary search"] },
      { contestId: 303, index: "C", name: "Stretch DP", rating: 1700, tags: ["dp"] },
      { contestId: 304, index: "C", name: "Stretch Fresh", rating: 1800, tags: ["graphs"] },
    ];

    const trio = buildDailyTrio({
      userId: "u1",
      day: "2026-12-14",
      cfRating: 1600,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(["dp", "greedy"]),
    });

    expect(trio.warmup).toMatchObject({ contestId: 302, index: "A" });
    expect(trio.stretch).toMatchObject({ contestId: 304, index: "C" });
  });

  it("falls back gracefully when every problem in the band overlaps yesterday's tags", () => {
    const synthetic: TrioCfProblem[] = [
      { contestId: 310, index: "A", name: "Only Option", rating: 1300, tags: ["dp"] },
    ];

    const trio = buildDailyTrio({
      userId: "u1",
      day: "2026-12-14",
      cfRating: 1600,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(["dp"]),
    });

    expect(trio.warmup).toMatchObject({ contestId: 310, index: "A" });
  });
});

describe("src/lib/trio swap-once", () => {
  const synthetic: TrioCfProblem[] = [
    { contestId: 400, index: "A", name: "Warmup 1", rating: 1300, tags: ["math"] },
    { contestId: 401, index: "A", name: "Warmup 2", rating: 1400, tags: ["strings"] },
    { contestId: 402, index: "A", name: "Warmup 3", rating: 1300, tags: ["dp"] },
  ];

  it("swaps an unswapped slot once to a different eligible problem and rejects a second swap", () => {
    const initial: TrioSlotState = {
      slot: "warmup",
      problemRef: {
        kind: "codeforces",
        contestId: 400,
        index: "A",
        name: "Warmup 1",
        rating: 1300,
        tags: ["math"],
      },
      swapped: false,
      completedAt: null,
    };

    const firstSwap = swapTrioSlot({
      userId: "u1",
      day: "2026-12-14",
      current: initial,
      cfRating: 1600,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(["dp"]),
      otherSlotProblemKeys: new Set(),
    });

    expect(firstSwap.ok).toBe(true);
    if (!firstSwap.ok) return;
    expect(firstSwap.problemRef).toMatchObject({
      kind: "codeforces",
      contestId: 401,
      index: "A",
    });

    const secondSwap = swapTrioSlot({
      userId: "u1",
      day: "2026-12-14",
      current: { ...initial, problemRef: firstSwap.problemRef, swapped: true },
      cfRating: 1600,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(["dp"]),
      otherSlotProblemKeys: new Set(),
    });

    expect(secondSwap).toEqual({ ok: false, reason: "already_swapped" });
  });

  it("rejects swapping an already completed slot", () => {
    const completed: TrioSlotState = {
      slot: "warmup",
      problemRef: {
        kind: "codeforces",
        contestId: 400,
        index: "A",
        name: "Warmup 1",
        rating: 1300,
        tags: ["math"],
      },
      swapped: false,
      completedAt: "2026-12-14T10:00:00.000Z",
    };

    const res = swapTrioSlot({
      userId: "u1",
      day: "2026-12-14",
      current: completed,
      cfRating: 1600,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set(),
      yesterdayTags: new Set(),
      otherSlotProblemKeys: new Set(),
    });

    expect(res).toEqual({ ok: false, reason: "already_completed" });
  });

  it("swaps a CSES slot to the next undone task in learning order", () => {
    const currentCses: TrioSlotState = {
      slot: "cses",
      problemRef: {
        kind: "cses",
        taskId: 1068,
        title: "Weird Algorithm",
        category: "Introductory Problems",
        sortOrder: 1,
      },
      swapped: false,
      completedAt: null,
    };

    const res = swapTrioSlot({
      userId: "u1",
      day: "2026-12-14",
      current: currentCses,
      cfRating: 1600,
      defaultRating: 1200,
      cfProblems: synthetic,
      csesProblems: SAMPLE_CSES,
      solvedProblemKeys: new Set(),
      queuedProblemKeys: new Set(),
      completedCsesTaskIds: new Set([1083]),
      yesterdayTags: new Set(),
      otherSlotProblemKeys: new Set(),
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.problemRef).toMatchObject({ kind: "cses", taskId: 1069, sortOrder: 3 });
  });
});

describe("src/lib/trio auto-completion and trio completion status", () => {
  it("finds earliest OK submission for incomplete CF trio slots only", () => {
    const slots: Array<TrioSlotState & { day: string }> = [
      {
        day: "2026-12-14",
        slot: "warmup",
        problemRef: {
          kind: "codeforces",
          contestId: 1900,
          index: "B",
          name: "Warmup B",
          rating: 1300,
          tags: ["math"],
        },
        swapped: false,
        completedAt: null,
      },
      {
        day: "2026-12-14",
        slot: "stretch",
        problemRef: {
          kind: "codeforces",
          contestId: 1901,
          index: "D",
          name: "Stretch D",
          rating: 1700,
          tags: ["dp"],
        },
        swapped: false,
        completedAt: "2026-12-14T08:00:00.000Z",
      },
      {
        day: "2026-12-14",
        slot: "cses",
        problemRef: {
          kind: "cses",
          taskId: 1068,
          title: "Weird Algorithm",
          category: "Introductory Problems",
          sortOrder: 1,
        },
        swapped: false,
        completedAt: null,
      },
    ];

    const completions = findTrioAutoCompletions(slots, [
      {
        contestId: 1900,
        problemIndex: "B",
        verdict: "WRONG_ANSWER",
        submittedAt: "2026-12-14T09:00:00.000Z",
      },
      {
        contestId: 1900,
        problemIndex: "B",
        verdict: "OK",
        submittedAt: "2026-12-14T11:30:00.000Z",
      },
      {
        contestId: 1900,
        problemIndex: "B",
        verdict: "OK",
        submittedAt: "2026-12-14T10:15:00.000Z",
      },
      {
        contestId: 1901,
        problemIndex: "D",
        verdict: "OK",
        submittedAt: "2026-12-14T07:00:00.000Z",
      },
    ]);

    expect(completions).toEqual([
      { day: "2026-12-14", slot: "warmup", completedAt: "2026-12-14T10:15:00.000Z" },
    ]);
  });

  it("marks trio complete only when all 3 slots have completedAt", () => {
    const base: TrioSlotState[] = [
      {
        slot: "warmup",
        problemRef: {
          kind: "codeforces",
          contestId: 1,
          index: "A",
          name: "A",
          rating: 1300,
          tags: [],
        },
        swapped: false,
        completedAt: "2026-12-14T10:00:00.000Z",
      },
      {
        slot: "stretch",
        problemRef: {
          kind: "codeforces",
          contestId: 2,
          index: "C",
          name: "C",
          rating: 1700,
          tags: [],
        },
        swapped: false,
        completedAt: "2026-12-14T11:00:00.000Z",
      },
      {
        slot: "cses",
        problemRef: {
          kind: "cses",
          taskId: 1068,
          title: "Weird Algorithm",
          category: "Introductory Problems",
          sortOrder: 1,
        },
        swapped: false,
        completedAt: null,
      },
    ];

    expect(isTrioComplete(base)).toBe(false);
    expect(isTrioComplete(base.slice(0, 2))).toBe(false);
    expect(
      isTrioComplete(base.map((s) => ({ ...s, completedAt: "2026-12-14T12:00:00.000Z" }))),
    ).toBe(true);
  });
});
