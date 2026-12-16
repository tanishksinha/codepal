import { ACTIVITY_CONFIG, type ActivitySource } from "@/config/activity";
import { localDay } from "./day";

export interface DerivedActivityEvent {
  source: Exclude<ActivitySource, "manual">;
  day: string;
  points: number;
  kind: string;
  ref: string;
  meta: Record<string, unknown>;
}

export interface CfSubmissionForActivity {
  submissionId: number;
  contestId: number | null;
  problemIndex: string;
  verdict: string | null;
  submittedAt: string;
}

export interface CfProblemInfoForActivity {
  name: string;
  rating: number | null;
}

export interface CfRatedContestForActivity {
  contestId: number;
  contestName: string;
  eventTimeIso: string;
}

export interface GithubContributionDay {
  date: string;
  contributionCount: number;
}

export function cfSolvePoints(rating: number | null): number {
  if (rating === null || rating < 1200) {
    return ACTIVITY_CONFIG.cfSolvePoints.unratedOrBelow1200;
  }
  if (rating < 1600) {
    return ACTIVITY_CONFIG.cfSolvePoints.band1200To1599;
  }
  if (rating < 2000) {
    return ACTIVITY_CONFIG.cfSolvePoints.band1600To1999;
  }
  return ACTIVITY_CONFIG.cfSolvePoints.band2000AndUp;
}

export function githubPoints(contributionCount: number): number {
  if (!Number.isFinite(contributionCount) || contributionCount <= 0) {
    return 0;
  }
  const raw = Math.floor(contributionCount / ACTIVITY_CONFIG.githubContributionsPerPoint);
  return Math.min(ACTIVITY_CONFIG.githubDailyPointCap, raw);
}

export function manualPoints(points: number): number {
  if (
    !Number.isInteger(points) ||
    points < ACTIVITY_CONFIG.manualMinPoints ||
    points > ACTIVITY_CONFIG.manualMaxPoints
  ) {
    throw new Error(
      `Manual activity points must be an integer between ${String(ACTIVITY_CONFIG.manualMinPoints)} and ${String(ACTIVITY_CONFIG.manualMaxPoints)}`,
    );
  }
  return points;
}

/**
 * Derives deterministic Codeforces activity events:
 * - First OK submission per problem (earliest submittedAt, tie-broken by submissionId)
 * - Rated contest participation (+2 points on the contest's local day)
 */
export function deriveCodeforcesEvents(input: {
  submissions: readonly CfSubmissionForActivity[];
  problemsByKey: ReadonlyMap<string, CfProblemInfoForActivity>;
  ratedContests: readonly CfRatedContestForActivity[];
  timezone: string;
}): DerivedActivityEvent[] {
  const firstSolveByKey = new Map<
    string,
    { contestId: number; problemIndex: string; submittedAtMs: number; submissionId: number }
  >();

  for (const sub of input.submissions) {
    if (sub.verdict !== "OK" || sub.contestId === null) continue;
    const submittedAtMs = Date.parse(sub.submittedAt);
    if (!Number.isFinite(submittedAtMs)) continue;

    const key = `${String(sub.contestId)}:${sub.problemIndex}`;
    const existing = firstSolveByKey.get(key);
    if (
      !existing ||
      submittedAtMs < existing.submittedAtMs ||
      (submittedAtMs === existing.submittedAtMs && sub.submissionId < existing.submissionId)
    ) {
      firstSolveByKey.set(key, {
        contestId: sub.contestId,
        problemIndex: sub.problemIndex,
        submittedAtMs,
        submissionId: sub.submissionId,
      });
    }
  }

  const events: DerivedActivityEvent[] = [];

  const sortedSolveKeys = Array.from(firstSolveByKey.keys()).sort();
  for (const key of sortedSolveKeys) {
    const solve = firstSolveByKey.get(key);
    if (!solve) continue;
    const info = input.problemsByKey.get(key);
    const rating = info?.rating ?? null;
    events.push({
      source: "codeforces",
      day: localDay(solve.submittedAtMs, input.timezone),
      points: cfSolvePoints(rating),
      kind: "solve",
      ref: `cf:solve:${key}`,
      meta: {
        contestId: solve.contestId,
        index: solve.problemIndex,
        name: info?.name ?? `${String(solve.contestId)}${solve.problemIndex}`,
        rating,
      },
    });
  }

  const seenContests = new Set<number>();
  const sortedContests = [...input.ratedContests].sort((a, b) => a.contestId - b.contestId);
  for (const contest of sortedContests) {
    if (seenContests.has(contest.contestId)) continue;
    const eventMs = Date.parse(contest.eventTimeIso);
    if (!Number.isFinite(eventMs)) continue;
    seenContests.add(contest.contestId);
    events.push({
      source: "codeforces",
      day: localDay(eventMs, input.timezone),
      points: ACTIVITY_CONFIG.cfRatedContestPoints,
      kind: "rated_contest",
      ref: `cf:contest:${String(contest.contestId)}`,
      meta: {
        contestId: contest.contestId,
        contestName: contest.contestName,
      },
    });
  }

  return events;
}

/**
 * Derives GitHub activity events from the GraphQL contributionCalendar days.
 * Days yielding 0 points (0 or 1 contribution) emit no row.
 */
export function deriveGithubEvents(days: readonly GithubContributionDay[]): DerivedActivityEvent[] {
  const events: DerivedActivityEvent[] = [];
  for (const item of days) {
    const pts = githubPoints(item.contributionCount);
    if (pts <= 0) continue;
    events.push({
      source: "github",
      day: item.date,
      points: pts,
      kind: "contributions",
      ref: `gh:${item.date}`,
      meta: { contributions: item.contributionCount },
    });
  }
  return events;
}
