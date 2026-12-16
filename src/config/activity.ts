/**
 * Scoring, heatmap level, and streak protection constants (SPEC section 8.5).
 * Keep all tuning constants in one place so tests and UI stay in sync.
 */
export const ACTIVITY_CONFIG = {
  /** Codeforces first-AC solve points by problem rating band. */
  cfSolvePoints: {
    unratedOrBelow1200: 1,
    band1200To1599: 2,
    band1600To1999: 3,
    band2000AndUp: 4,
  },
  /** Bonus points awarded on the day of a rated Codeforces contest. */
  cfRatedContestPoints: 2,
  /** GitHub contributions required per 1 point, and daily cap. */
  githubContributionsPerPoint: 2,
  githubDailyPointCap: 3,
  /** Allowed manual entry point bounds. */
  manualMinPoints: 1,
  manualMaxPoints: 3,
  /** Minimum daily points required for a day to count as active. */
  activeDayMinPoints: 1,
  /** Heatmap level thresholds (inclusive minimums for levels 1..4). */
  levelThresholds: {
    level1: 1,
    level2: 3,
    level3: 6,
    level4: 10,
  },
  /** Local hour (0..23) at and after which a 0-point unprotected day is "At risk". */
  atRiskLocalHour: 18,
  /** Manual streak freezes allowed per calendar month (counted by missed day's month). */
  freezesPerMonth: 2,
  /** Hours after a missed day ends (in user's timezone) during which a freeze may be applied. */
  freezeWindowHours: 24,
  /** Maximum active days for an open-ended exam mode toggle before it auto-ends. */
  examAutoEndDays: 60,
  /** Trailing weeks shown in /today's compact heatmap and /activity's default view. */
  todayHeatmapWeeks: 26,
  fullHeatmapWeeks: 53,
} as const;

export const MANUAL_ACTIVITY_KINDS = [
  { value: "study", label: "Study" },
  { value: "exam_prep", label: "Exam prep" },
  { value: "project", label: "Project work" },
  { value: "reading", label: "Reading" },
] as const;

export type ManualActivityKind = (typeof MANUAL_ACTIVITY_KINDS)[number]["value"];
export type ActivitySource = "codeforces" | "github" | "manual";
export type ProtectionKind = "freeze" | "exam" | "vacation";
export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;
