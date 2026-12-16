import { describe, expect, it } from "vitest";
import { FakeClock } from "@/lib/net/clock";
import {
  addDays,
  buildTrailingWeeksGrid,
  buildYearHeatmapGrid,
  canApplyFreeze,
  cfSolvePoints,
  computeStreak,
  dayBoundsUtc,
  deriveCodeforcesEvents,
  deriveGithubEvents,
  getEligibleFreezeDays,
  githubPoints,
  heatmapLevel,
  isExamModeActive,
  localDay,
  manualPoints,
  summarizeActivityByDay,
  type ActivityEventInput,
  type StreakProtectionInput,
} from "@/lib/activity";

describe("activity points and heatmap levels (SPEC 8.5)", () => {
  it("scores Codeforces solves by rating band and unrated fallback", () => {
    expect(cfSolvePoints(null)).toBe(1);
    expect(cfSolvePoints(800)).toBe(1);
    expect(cfSolvePoints(1199)).toBe(1);
    expect(cfSolvePoints(1200)).toBe(2);
    expect(cfSolvePoints(1599)).toBe(2);
    expect(cfSolvePoints(1600)).toBe(3);
    expect(cfSolvePoints(1999)).toBe(3);
    expect(cfSolvePoints(2000)).toBe(4);
    expect(cfSolvePoints(3500)).toBe(4);
  });

  it("scores GitHub contributions as 1 per 2 contributions, capped at 3", () => {
    expect(githubPoints(0)).toBe(0);
    expect(githubPoints(1)).toBe(0);
    expect(githubPoints(2)).toBe(1);
    expect(githubPoints(3)).toBe(1);
    expect(githubPoints(4)).toBe(2);
    expect(githubPoints(5)).toBe(2);
    expect(githubPoints(6)).toBe(3);
    expect(githubPoints(50)).toBe(3);
  });

  it("validates manual log points to 1..3", () => {
    expect(manualPoints(1)).toBe(1);
    expect(manualPoints(2)).toBe(2);
    expect(manualPoints(3)).toBe(3);
    expect(() => manualPoints(0)).toThrow();
    expect(() => manualPoints(4)).toThrow();
    expect(() => manualPoints(1.5)).toThrow();
  });

  it("maps daily point totals to heatmap levels 0..4", () => {
    expect(heatmapLevel(0)).toBe(0);
    expect(heatmapLevel(1)).toBe(1);
    expect(heatmapLevel(2)).toBe(1);
    expect(heatmapLevel(3)).toBe(2);
    expect(heatmapLevel(5)).toBe(2);
    expect(heatmapLevel(6)).toBe(3);
    expect(heatmapLevel(9)).toBe(3);
    expect(heatmapLevel(10)).toBe(4);
    expect(heatmapLevel(42)).toBe(4);
  });
});

describe("timezone and DST boundaries (SPEC 8.5)", () => {
  it("handles Asia/Kolkata midnight boundary (18:29 vs 18:30 UTC)", () => {
    const beforeMidnightIst = Date.UTC(2026, 11, 14, 18, 29, 59); // 2026-12-14 23:59:59 IST
    const atMidnightIst = Date.UTC(2026, 11, 14, 18, 30, 0); // 2026-12-15 00:00:00 IST

    expect(localDay(beforeMidnightIst, "Asia/Kolkata")).toBe("2026-12-14");
    expect(localDay(atMidnightIst, "Asia/Kolkata")).toBe("2026-12-15");

    const bounds = dayBoundsUtc("2026-12-15", "Asia/Kolkata");
    expect(bounds.startMs).toBe(Date.UTC(2026, 11, 14, 18, 30, 0));
    expect(bounds.endMs).toBe(Date.UTC(2026, 11, 15, 18, 30, 0));
    expect(bounds.endMs - bounds.startMs).toBe(24 * 60 * 60 * 1000);
  });

  it("handles negative-offset timezone (America/New_York) midnight boundaries", () => {
    // EST is UTC-5 in December: 04:59:59 UTC is 23:59:59 previous day EST
    const beforeMidnightEst = Date.UTC(2026, 11, 15, 4, 59, 59);
    const atMidnightEst = Date.UTC(2026, 11, 15, 5, 0, 0);

    expect(localDay(beforeMidnightEst, "America/New_York")).toBe("2026-12-14");
    expect(localDay(atMidnightEst, "America/New_York")).toBe("2026-12-15");
  });

  it("handles DST spring-forward (23h day) and fall-back (25h day) in America/New_York", () => {
    // 2026-03-08: America/New_York springs forward at 02:00 EST -> 03:00 EDT (23 hours)
    const springBounds = dayBoundsUtc("2026-03-08", "America/New_York");
    expect(springBounds.endMs - springBounds.startMs).toBe(23 * 60 * 60 * 1000);
    expect(localDay(springBounds.startMs - 1000, "America/New_York")).toBe("2026-03-07");
    expect(localDay(springBounds.startMs, "America/New_York")).toBe("2026-03-08");
    expect(localDay(springBounds.endMs, "America/New_York")).toBe("2026-03-09");

    // 2026-11-01: America/New_York falls back at 02:00 EDT -> 01:00 EST (25 hours)
    const fallBounds = dayBoundsUtc("2026-11-01", "America/New_York");
    expect(fallBounds.endMs - fallBounds.startMs).toBe(25 * 60 * 60 * 1000);
    expect(localDay(fallBounds.startMs - 1000, "America/New_York")).toBe("2026-10-31");
    expect(localDay(fallBounds.startMs, "America/New_York")).toBe("2026-11-01");
    expect(localDay(fallBounds.endMs, "America/New_York")).toBe("2026-11-02");
  });

  it("handles leap year arithmetic (2028-02-29)", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2028-02-29", 1)).toBe("2028-03-01");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
});

describe("deriving Codeforces and GitHub activity events", () => {
  it("counts only the first OK submission per problem, handles duplicates, and rescores when rating is assigned later", () => {
    const submissions = [
      // Duplicate / later solve of 2000A on a later day must be ignored
      {
        submissionId: 3,
        contestId: 2000,
        problemIndex: "A",
        verdict: "OK",
        submittedAt: "2026-12-10T10:00:00Z",
      },
      // Non-OK attempt earlier must be ignored
      {
        submissionId: 1,
        contestId: 2000,
        problemIndex: "A",
        verdict: "WRONG_ANSWER",
        submittedAt: "2026-12-08T10:00:00Z",
      },
      // First OK solve of 2000A at 18:45 UTC -> 2026-12-09 in Asia/Kolkata
      {
        submissionId: 2,
        contestId: 2000,
        problemIndex: "A",
        verdict: "OK",
        submittedAt: "2026-12-08T18:45:00Z",
      },
      // Unrated problem solve
      {
        submissionId: 4,
        contestId: 2001,
        problemIndex: "B",
        verdict: "OK",
        submittedAt: "2026-12-09T06:00:00Z",
      },
    ];

    const problemsBeforeRating = new Map<string, { name: string; rating: number | null }>([
      ["2000:A", { name: "Alpha", rating: 1700 }],
      ["2001:B", { name: "Beta", rating: null }],
    ]);

    const ratedContests = [
      {
        contestId: 2000,
        contestName: "Codeforces Round 999",
        eventTimeIso: "2026-12-08T14:35:00Z", // 20:05 IST -> 2026-12-08
      },
    ];

    const firstRun = deriveCodeforcesEvents({
      submissions,
      problemsByKey: problemsBeforeRating,
      ratedContests,
      timezone: "Asia/Kolkata",
    });

    expect(firstRun).toEqual([
      {
        source: "codeforces",
        day: "2026-12-09",
        points: 3,
        kind: "solve",
        ref: "cf:solve:2000:A",
        meta: { contestId: 2000, index: "A", name: "Alpha", rating: 1700 },
      },
      {
        source: "codeforces",
        day: "2026-12-09",
        points: 1,
        kind: "solve",
        ref: "cf:solve:2001:B",
        meta: { contestId: 2001, index: "B", name: "Beta", rating: null },
      },
      {
        source: "codeforces",
        day: "2026-12-08",
        points: 2,
        kind: "rated_contest",
        ref: "cf:contest:2000",
        meta: { contestId: 2000, contestName: "Codeforces Round 999" },
      },
    ]);

    // Later sync assigns rating 2100 to 2001:B -> same ref rescored from 1 to 4 points
    const problemsAfterRating = new Map(problemsBeforeRating);
    problemsAfterRating.set("2001:B", { name: "Beta", rating: 2100 });

    const secondRun = deriveCodeforcesEvents({
      submissions,
      problemsByKey: problemsAfterRating,
      ratedContests,
      timezone: "Asia/Kolkata",
    });

    const betaEvent = secondRun.find((e) => e.ref === "cf:solve:2001:B");
    expect(betaEvent?.points).toBe(4);
  });

  it("derives GitHub contribution events only for days with >= 2 contributions", () => {
    const events = deriveGithubEvents([
      { date: "2026-12-01", contributionCount: 0 },
      { date: "2026-12-02", contributionCount: 1 },
      { date: "2026-12-03", contributionCount: 2 },
      { date: "2026-12-04", contributionCount: 5 },
      { date: "2026-12-05", contributionCount: 12 },
    ]);

    expect(events).toEqual([
      {
        source: "github",
        day: "2026-12-03",
        points: 1,
        kind: "contributions",
        ref: "gh:2026-12-03",
        meta: { contributions: 2 },
      },
      {
        source: "github",
        day: "2026-12-04",
        points: 2,
        kind: "contributions",
        ref: "gh:2026-12-04",
        meta: { contributions: 5 },
      },
      {
        source: "github",
        day: "2026-12-05",
        points: 3,
        kind: "contributions",
        ref: "gh:2026-12-05",
        meta: { contributions: 12 },
      },
    ]);
  });
});

describe("streak computation, protections, freezes, and hand-computed acceptance cases", () => {
  it("matches a hand-computed multi-week case with a freeze, an exam range, and today unfinished", () => {
    // Today = 2026-12-15 19:00 IST (13:30 UTC) -> after 18:00 local!
    // Hand-computed timeline:
    //   2026-12-05: 2 pts  (active, day 1 of run)
    //   2026-12-06: 0 pts  (missed -> breaks before 12-07)
    //   2026-12-07: 3 pts  (active #1)
    //   2026-12-08: 1 pt   (active #2)
    //   2026-12-09..11: 0 pts (exam range -> skipped, neither extends nor breaks)
    //   2026-12-12: 4 pts  (active #3)
    //   2026-12-13: 0 pts  (freeze -> skipped, neither extends nor breaks)
    //   2026-12-14: 2 pts  (active #4)
    //   2026-12-15 (today): 0 pts (does not break yet; after 18:00 IST -> at risk!)
    // Expected: currentStreak = 4, longestStreak = 4, atRisk = true, freezesLeft = 1
    const clock = new FakeClock(Date.UTC(2026, 11, 15, 13, 30, 0));
    const events: ActivityEventInput[] = [
      { source: "codeforces", day: "2026-12-05", points: 2 },
      { source: "codeforces", day: "2026-12-07", points: 3 },
      { source: "manual", day: "2026-12-08", points: 1 },
      { source: "codeforces", day: "2026-12-12", points: 4 },
      { source: "github", day: "2026-12-14", points: 2 },
    ];
    const protections: StreakProtectionInput[] = [
      { kind: "exam", startDay: "2026-12-09", endDay: "2026-12-11" },
      { kind: "freeze", startDay: "2026-12-13", endDay: "2026-12-13" },
    ];

    const summary = summarizeActivityByDay(events);
    const result = computeStreak({
      totalsByDay: summary.totalsByDay,
      protections,
      clock,
      timezone: "Asia/Kolkata",
    });

    expect(result.today).toBe("2026-12-15");
    expect(result.todayPoints).toBe(0);
    expect(result.currentStreak).toBe(4);
    expect(result.longestStreak).toBe(4);
    expect(result.atRisk).toBe(true);
    expect(result.freezesUsedThisMonth).toBe(1);
    expect(result.freezesLeftThisMonth).toBe(1);
    expect(result.examModeActive).toBe(false);
  });

  it("does not mark atRisk before 18:00 local, or once points are earned, or while today is protected", () => {
    const baseEvents: ActivityEventInput[] = [
      { source: "codeforces", day: "2026-12-14", points: 2 },
    ];
    const { totalsByDay } = summarizeActivityByDay(baseEvents);

    // 17:59 IST = 12:29 UTC
    const beforeSix = computeStreak({
      totalsByDay,
      protections: [],
      clock: new FakeClock(Date.UTC(2026, 11, 15, 12, 29, 0)),
      timezone: "Asia/Kolkata",
    });
    expect(beforeSix.atRisk).toBe(false);
    expect(beforeSix.currentStreak).toBe(1);

    // 18:00 IST = 12:30 UTC -> at risk
    const atSix = computeStreak({
      totalsByDay,
      protections: [],
      clock: new FakeClock(Date.UTC(2026, 11, 15, 12, 30, 0)),
      timezone: "Asia/Kolkata",
    });
    expect(atSix.atRisk).toBe(true);

    // Protected today by exam mode -> not at risk, examModeActive true
    const inExam = computeStreak({
      totalsByDay,
      protections: [{ kind: "exam", startDay: "2026-12-15", endDay: null }],
      clock: new FakeClock(Date.UTC(2026, 11, 15, 15, 0, 0)),
      timezone: "Asia/Kolkata",
    });
    expect(inExam.atRisk).toBe(false);
    expect(inExam.examModeActive).toBe(true);

    // Earned 1 point today -> streak extends to 2, not at risk
    const earned = computeStreak({
      totalsByDay: { ...totalsByDay, "2026-12-15": 1 },
      protections: [],
      clock: new FakeClock(Date.UTC(2026, 11, 15, 15, 0, 0)),
      timezone: "Asia/Kolkata",
    });
    expect(earned.currentStreak).toBe(2);
    expect(earned.atRisk).toBe(false);
  });

  it("auto-ends open-ended exam mode after 60 days", () => {
    const openExam: StreakProtectionInput[] = [
      { kind: "exam", startDay: "2026-01-01", endDay: null },
    ];

    // Day 1 (index 0): 2026-01-01 -> active
    expect(isExamModeActive(openExam, "2026-01-01")).toBe(true);
    // Day 60 (index 59): 2026-03-01 (2026 is non-leap: Jan=31, Feb=28 -> 31+28=59 days after Jan 1 is Mar 1)
    expect(addDays("2026-01-01", 59)).toBe("2026-03-01");
    expect(isExamModeActive(openExam, "2026-03-01")).toBe(true);
    // Day 61: 2026-03-02 -> auto-ended!
    expect(isExamModeActive(openExam, "2026-03-02")).toBe(false);

    // Verify streak breaks on day 61 if missed
    const clock = new FakeClock(Date.UTC(2026, 2, 3, 10, 0, 0)); // 2026-03-03
    const res = computeStreak({
      totalsByDay: { "2025-12-31": 2 },
      protections: openExam,
      clock,
      timezone: "UTC",
    });
    expect(res.currentStreak).toBe(0);
    expect(res.examModeActive).toBe(false);
  });

  it("handles an exam range overlapping an existing freeze without double-counting or refunding the freeze", () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 15, 10, 0, 0));
    const protections: StreakProtectionInput[] = [
      { kind: "freeze", startDay: "2026-12-10", endDay: "2026-12-10" },
      { kind: "exam", startDay: "2026-12-09", endDay: "2026-12-12" },
    ];
    const res = computeStreak({
      totalsByDay: { "2026-12-08": 2, "2026-12-13": 2, "2026-12-14": 2 },
      protections,
      clock,
      timezone: "UTC",
    });

    // 12-08, 12-13, 12-14 = 3 active days (09..12 skipped once)
    expect(res.currentStreak).toBe(3);
    // Freeze is still spent (no refund)
    expect(res.freezesUsedThisMonth).toBe(1);
    expect(res.freezesLeftThisMonth).toBe(1);
  });

  it("recomputes streak accurately when late events arrive for past days", () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 15, 10, 0, 0));
    const beforeLate = computeStreak({
      totalsByDay: { "2026-12-12": 2, "2026-12-14": 3 },
      protections: [],
      clock,
      timezone: "UTC",
    });
    expect(beforeLate.currentStreak).toBe(1);

    const afterLate = computeStreak({
      totalsByDay: { "2026-12-12": 2, "2026-12-13": 1, "2026-12-14": 3 },
      protections: [],
      clock,
      timezone: "UTC",
    });
    expect(afterLate.currentStreak).toBe(3);
  });

  it("handles leap year streaks cleanly across 2028-02-28 -> 2028-02-29 -> 2028-03-01", () => {
    const clock = new FakeClock(Date.UTC(2028, 2, 1, 12, 0, 0)); // 2028-03-01 UTC
    const res = computeStreak({
      totalsByDay: { "2028-02-28": 1, "2028-02-29": 2, "2028-03-01": 1 },
      protections: [],
      clock,
      timezone: "UTC",
    });
    expect(res.currentStreak).toBe(3);
    expect(res.longestStreak).toBe(3);
  });

  it("enforces freeze eligibility: 24h window in user timezone, no duplicates, and 2-per-month cap by missed day month", () => {
    // Missed day: 2026-11-30 in Asia/Kolkata.
    // Ends at 2026-11-30 18:30:00 UTC. 24h window closes at 2026-12-01 18:30:00 UTC.
    const withinWindow = new FakeClock(Date.UTC(2026, 11, 1, 18, 29, 59));
    const afterWindow = new FakeClock(Date.UTC(2026, 11, 1, 18, 30, 0));

    // Even if December already has 2 freezes, November still has 2 left!
    const decFull: StreakProtectionInput[] = [
      { kind: "freeze", startDay: "2026-12-02", endDay: "2026-12-02" },
      { kind: "freeze", startDay: "2026-12-03", endDay: "2026-12-03" },
    ];
    expect(
      canApplyFreeze({
        day: "2026-11-30",
        totalsByDay: {},
        protections: decFull,
        clock: withinWindow,
        timezone: "Asia/Kolkata",
      }),
    ).toEqual({ ok: true });

    // Expired 1 second later
    expect(
      canApplyFreeze({
        day: "2026-11-30",
        totalsByDay: {},
        protections: [],
        clock: afterWindow,
        timezone: "Asia/Kolkata",
      }),
    ).toEqual({ ok: false, reason: "window_expired" });

    // Applying a freeze twice to the same day fails
    expect(
      canApplyFreeze({
        day: "2026-11-30",
        totalsByDay: {},
        protections: [{ kind: "freeze", startDay: "2026-11-30", endDay: "2026-11-30" }],
        clock: withinWindow,
        timezone: "Asia/Kolkata",
      }),
    ).toEqual({ ok: false, reason: "already_frozen" });

    // Month cap reached for missed day's month (November)
    expect(
      canApplyFreeze({
        day: "2026-11-30",
        totalsByDay: {},
        protections: [
          { kind: "freeze", startDay: "2026-11-05", endDay: "2026-11-05" },
          { kind: "freeze", startDay: "2026-11-18", endDay: "2026-11-18" },
        ],
        clock: withinWindow,
        timezone: "Asia/Kolkata",
      }),
    ).toEqual({ ok: false, reason: "month_cap_reached" });

    // Cannot freeze an already-active day or today
    expect(
      canApplyFreeze({
        day: "2026-11-30",
        totalsByDay: { "2026-11-30": 1 },
        protections: [],
        clock: withinWindow,
        timezone: "Asia/Kolkata",
      }),
    ).toEqual({ ok: false, reason: "already_active" });

    expect(
      canApplyFreeze({
        day: "2026-12-01",
        totalsByDay: {},
        protections: [],
        clock: withinWindow,
        timezone: "Asia/Kolkata",
      }),
    ).toEqual({ ok: false, reason: "future_or_today" });

    // Eligible freeze day finder returns yesterday when missed and within window
    expect(
      getEligibleFreezeDays({
        totalsByDay: {},
        protections: [],
        clock: withinWindow,
        timezone: "Asia/Kolkata",
      }),
    ).toEqual(["2026-11-30"]);
  });
});

describe("heatmap grid builder", () => {
  it("builds a 26-week trailing grid ending on today's week with per-source totals", () => {
    const events: ActivityEventInput[] = [
      { source: "codeforces", day: "2026-12-15", points: 3 },
      { source: "github", day: "2026-12-15", points: 2 },
      { source: "manual", day: "2026-12-15", points: 1 },
    ];
    const summary = summarizeActivityByDay(events);
    const grid = buildTrailingWeeksGrid({
      weeks: 26,
      today: "2026-12-15",
      summary,
      protections: [],
    });

    expect(grid.weeks.length).toBe(26);
    for (const week of grid.weeks) {
      expect(week.days.length).toBe(7);
    }

    const todayCell = grid.weeks.flatMap((w) => w.days).find((d) => d.day === "2026-12-15");
    expect(todayCell).toBeDefined();
    expect(todayCell?.isToday).toBe(true);
    expect(todayCell?.total).toBe(6);
    expect(todayCell?.level).toBe(3);
    expect(todayCell?.bySource).toEqual({ codeforces: 3, github: 2, manual: 1 });
  });

  it("builds a full calendar year grid including leap day 2028-02-29", () => {
    const summary = summarizeActivityByDay([
      { source: "codeforces", day: "2028-02-29", points: 4 },
    ]);
    const grid = buildYearHeatmapGrid({
      year: 2028,
      today: "2028-06-01",
      summary,
      protections: [],
    });

    const inRange = grid.weeks.flatMap((w) => w.days).filter((d) => d.inRange);
    expect(inRange.length).toBe(366);
    const leapCell = inRange.find((d) => d.day === "2028-02-29");
    expect(leapCell?.total).toBe(4);
    expect(leapCell?.level).toBe(2);
  });
});
