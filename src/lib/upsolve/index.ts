import { UPSOLVE_CONFIG } from "@/config/upsolve";

export interface UpsolveContest {
  id: number;
  name: string;
  phase: string;
  startTime: string | null;
  durationSeconds: number;
}

export interface UpsolveProblem {
  contestId: number;
  index: string;
  name: string;
  rating: number | null;
  tags: readonly string[];
}

export interface UpsolveSubmission {
  submissionId: number;
  contestId: number | null;
  problemIndex: string;
  problemName: string;
  verdict: string | null;
  participantType: string;
  isTeam: boolean;
  submittedAt: string;
}

export interface UpsolveSettings {
  upsolveWindow: number;
  upsolveHistoryDays: number;
  includeVirtual: boolean;
  defaultRating: number;
}

export interface UpsolveCandidate {
  contestId: number;
  problemIndex: string;
  attemptVerdict: string | null;
  priority: number;
}

export type UpsolveStatus = "pending" | "snoozed" | "solved" | "dismissed";

export interface UpsolveExistingItem {
  id: string;
  contestId: number;
  problemIndex: string;
  status: UpsolveStatus;
  attemptVerdict: string | null;
  priority: number;
  notes: string;
}

export interface UpsolveReconcilePlan {
  inserts: UpsolveCandidate[];
  updates: Array<{ id: string; priority: number; attemptVerdict: string | null }>;
  autoSolves: Array<{ id: string; solvedAt: string }>;
  removals: string[];
}

export interface PriorityInput {
  problemRating: number | null;
  currentRating: number;
  attemptVerdict: string | null;
  ageDays: number;
}

const MS_PER_DAY = 86_400_000;

function problemKey(contestId: number, index: string): string {
  return `${String(contestId)}:${index}`;
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function twinKey(startTimeIso: string, problemName: string): string {
  return `${startTimeIso}|${normalizeName(problemName)}`;
}

function isContestParticipation(participantType: string, includeVirtual: boolean): boolean {
  if (participantType === "CONTESTANT" || participantType === "OUT_OF_COMPETITION") {
    return true;
  }
  return includeVirtual && participantType === "VIRTUAL";
}

function deduplicateSubmissions(submissions: readonly UpsolveSubmission[]): UpsolveSubmission[] {
  const byId = new Map<number, UpsolveSubmission>();
  for (const sub of submissions) {
    if (!byId.has(sub.submissionId)) {
      byId.set(sub.submissionId, sub);
    }
  }
  return [...byId.values()];
}

function buildFirstSolvedMaps(
  submissions: readonly UpsolveSubmission[],
  contestById: ReadonlyMap<number, UpsolveContest>,
  problemNameByKey: ReadonlyMap<string, string>,
): { byProblem: Map<string, string>; byTwin: Map<string, string> } {
  const byProblem = new Map<string, string>();
  const byTwin = new Map<string, string>();

  for (const sub of submissions) {
    if (sub.verdict !== "OK" || sub.contestId === null) continue;
    const key = problemKey(sub.contestId, sub.problemIndex);
    const existing = byProblem.get(key);
    if (existing === undefined || sub.submittedAt < existing) {
      byProblem.set(key, sub.submittedAt);
    }

    const contest = contestById.get(sub.contestId);
    const name = sub.problemName || problemNameByKey.get(key) || "";
    if (contest?.startTime && name) {
      const tKey = twinKey(contest.startTime, name);
      const existingTwin = byTwin.get(tKey);
      if (existingTwin === undefined || sub.submittedAt < existingTwin) {
        byTwin.set(tKey, sub.submittedAt);
      }
    }
  }

  return { byProblem, byTwin };
}

export function computeUpsolvePriority(input: PriorityInput): number {
  const closeness =
    input.problemRating === null
      ? UPSOLVE_CONFIG.unratedCloseness
      : Math.max(
          0,
          1 -
            Math.abs(input.problemRating - (input.currentRating + UPSOLVE_CONFIG.targetOffset)) /
              UPSOLVE_CONFIG.closenessSpread,
        );

  const attemptBonus =
    input.attemptVerdict !== null && UPSOLVE_CONFIG.closeAttemptVerdicts.has(input.attemptVerdict)
      ? UPSOLVE_CONFIG.closeAttemptBonus
      : 0;

  const clampedAge = Math.max(0, input.ageDays);
  const agePenalty =
    UPSOLVE_CONFIG.agePenaltyWeight * (1 - 0.5 ** (clampedAge / UPSOLVE_CONFIG.ageHalfLifeDays));

  return Number((closeness + attemptBonus - agePenalty).toFixed(4));
}

export interface SelectUpsolveInput {
  submissions: readonly UpsolveSubmission[];
  contests: readonly UpsolveContest[];
  problems: readonly UpsolveProblem[];
  currentRating: number;
  settings: UpsolveSettings;
  now?: Date;
}

export function selectUpsolveCandidates(input: SelectUpsolveInput): UpsolveCandidate[] {
  const now = input.now ?? new Date();
  const dedupedSubs = deduplicateSubmissions(input.submissions);
  if (dedupedSubs.length === 0) return [];

  const contestById = new Map<number, UpsolveContest>();
  for (const contest of input.contests) {
    contestById.set(contest.id, contest);
  }

  const problemNameByKey = new Map<string, string>();
  const problemsByContest = new Map<number, UpsolveProblem[]>();
  for (const prob of input.problems) {
    problemNameByKey.set(problemKey(prob.contestId, prob.index), prob.name);
    const list = problemsByContest.get(prob.contestId);
    if (list) {
      list.push(prob);
    } else {
      problemsByContest.set(prob.contestId, [prob]);
    }
  }

  const cutoffMs = now.getTime() - input.settings.upsolveHistoryDays * MS_PER_DAY;
  const participatedContests = new Set<number>();
  // Track last non-OK attempt during the contest (ignoring team submissions).
  const lastAttemptByProblem = new Map<
    string,
    { verdict: string | null; submittedAt: string; submissionId: number }
  >();

  for (const sub of dedupedSubs) {
    if (sub.contestId === null || sub.isTeam) continue;
    if (!isContestParticipation(sub.participantType, input.settings.includeVirtual)) continue;

    const contest = contestById.get(sub.contestId);
    if (!contest || contest.phase !== "FINISHED" || !contest.startTime) continue;

    const endMs = new Date(contest.startTime).getTime() + contest.durationSeconds * 1000;
    if (endMs < cutoffMs) continue;

    participatedContests.add(contest.id);

    if (sub.verdict !== "OK") {
      const key = problemKey(sub.contestId, sub.problemIndex);
      const prev = lastAttemptByProblem.get(key);
      if (
        !prev ||
        sub.submittedAt > prev.submittedAt ||
        (sub.submittedAt === prev.submittedAt && sub.submissionId > prev.submissionId)
      ) {
        lastAttemptByProblem.set(key, {
          verdict: sub.verdict,
          submittedAt: sub.submittedAt,
          submissionId: sub.submissionId,
        });
      }
    }
  }

  if (participatedContests.size === 0) return [];

  const { byProblem: solvedByProblem, byTwin: solvedByTwin } = buildFirstSolvedMaps(
    dedupedSubs,
    contestById,
    problemNameByKey,
  );

  const maxRating = input.currentRating + input.settings.upsolveWindow;
  const seenTwins = new Set<string>();
  const candidates: UpsolveCandidate[] = [];

  // Process participated contests deterministically (newest contest ID first).
  const sortedContestIds = [...participatedContests].sort((a, b) => b - a);
  for (const contestId of sortedContestIds) {
    const contest = contestById.get(contestId);
    if (!contest || !contest.startTime) continue;
    const contestProblems = problemsByContest.get(contestId) ?? [];

    const endMs = new Date(contest.startTime).getTime() + contest.durationSeconds * 1000;
    const ageDays = Math.max(0, (now.getTime() - endMs) / MS_PER_DAY);

    for (const prob of contestProblems) {
      const key = problemKey(contestId, prob.index);
      if (solvedByProblem.has(key)) continue;

      const tKey = twinKey(contest.startTime, prob.name);
      if (solvedByTwin.has(tKey) || seenTwins.has(tKey)) continue;

      if (prob.rating !== null && prob.rating > maxRating) continue;

      seenTwins.add(tKey);
      const attemptVerdict = lastAttemptByProblem.get(key)?.verdict ?? null;
      const priority = computeUpsolvePriority({
        problemRating: prob.rating,
        currentRating: input.currentRating,
        attemptVerdict,
        ageDays,
      });

      candidates.push({
        contestId,
        problemIndex: prob.index,
        attemptVerdict,
        priority,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (b.contestId !== a.contestId) return b.contestId - a.contestId;
    return a.problemIndex.localeCompare(b.problemIndex);
  });

  return candidates;
}

export interface ReconcileUpsolveInput {
  existing: readonly UpsolveExistingItem[];
  candidates: readonly UpsolveCandidate[];
  submissions: readonly UpsolveSubmission[];
  contests: readonly UpsolveContest[];
  problems: readonly UpsolveProblem[];
  currentRating: number;
  settings: UpsolveSettings;
}

export function reconcileUpsolveQueue(input: ReconcileUpsolveInput): UpsolveReconcilePlan {
  const dedupedSubs = deduplicateSubmissions(input.submissions);
  const contestById = new Map<number, UpsolveContest>();
  for (const c of input.contests) contestById.set(c.id, c);

  const problemByKey = new Map<string, UpsolveProblem>();
  const problemNameByKey = new Map<string, string>();
  for (const p of input.problems) {
    const key = problemKey(p.contestId, p.index);
    problemByKey.set(key, p);
    problemNameByKey.set(key, p.name);
  }

  const { byProblem: solvedByProblem, byTwin: solvedByTwin } = buildFirstSolvedMaps(
    dedupedSubs,
    contestById,
    problemNameByKey,
  );

  const existingByKey = new Map<string, UpsolveExistingItem>();
  for (const item of input.existing) {
    existingByKey.set(problemKey(item.contestId, item.problemIndex), item);
  }

  const candidateByKey = new Map<string, UpsolveCandidate>();
  for (const cand of input.candidates) {
    candidateByKey.set(problemKey(cand.contestId, cand.problemIndex), cand);
  }

  const inserts: UpsolveCandidate[] = [];
  const updates: Array<{ id: string; priority: number; attemptVerdict: string | null }> = [];
  const autoSolves: Array<{ id: string; solvedAt: string }> = [];
  const removals: string[] = [];

  for (const cand of input.candidates) {
    const key = problemKey(cand.contestId, cand.problemIndex);
    const existing = existingByKey.get(key);
    if (!existing) {
      inserts.push(cand);
    } else if (existing.status === "pending" || existing.status === "snoozed") {
      const priorityChanged =
        Math.abs(existing.priority - cand.priority) > UPSOLVE_CONFIG.priorityEpsilon;
      const verdictChanged = existing.attemptVerdict !== cand.attemptVerdict;
      if (priorityChanged || verdictChanged) {
        updates.push({
          id: existing.id,
          priority: cand.priority,
          attemptVerdict: cand.attemptVerdict,
        });
      }
    }
  }

  const maxRating = input.currentRating + input.settings.upsolveWindow;
  for (const item of input.existing) {
    if (item.status === "solved") continue;
    const key = problemKey(item.contestId, item.problemIndex);
    const prob = problemByKey.get(key);
    const contest = contestById.get(item.contestId);

    const directSolvedAt = solvedByProblem.get(key);
    const twinSolvedAt =
      contest?.startTime && prob?.name
        ? solvedByTwin.get(twinKey(contest.startTime, prob.name))
        : undefined;
    const solvedAt =
      directSolvedAt && twinSolvedAt
        ? directSolvedAt < twinSolvedAt
          ? directSolvedAt
          : twinSolvedAt
        : (directSolvedAt ?? twinSolvedAt);

    if (solvedAt) {
      autoSolves.push({ id: item.id, solvedAt });
      continue;
    }

    // If a problem was queued while unrated and later got rated outside the window,
    // remove it only if untouched (still pending with no notes).
    if (
      item.status === "pending" &&
      item.notes.trim().length === 0 &&
      !candidateByKey.has(key) &&
      prob &&
      prob.rating !== null &&
      prob.rating > maxRating
    ) {
      removals.push(item.id);
    }
  }

  return { inserts, updates, autoSolves, removals };
}

export function isUpsolveItemVisible(
  status: UpsolveStatus,
  snoozedUntil: string | null,
  now: Date = new Date(),
): boolean {
  if (status === "pending") return true;
  if (status === "snoozed") {
    if (!snoozedUntil) return true;
    return new Date(snoozedUntil).getTime() <= now.getTime();
  }
  return false;
}

export function resolveEffectiveRating(
  latestRatingChange: number | null,
  userInfoRating: number | null,
  defaultRating: number,
): number {
  return latestRatingChange ?? userInfoRating ?? defaultRating;
}

export type HandleChangePlan =
  | { shouldReset: false }
  | {
      shouldReset: true;
      clearSubmissions: true;
      clearNonSolvedUpsolve: true;
      resetSyncState: true;
    };

export function planHandleChange(
  previousHandle: string | null,
  nextHandle: string | null,
): HandleChangePlan {
  const prev = previousHandle?.trim().toLowerCase() ?? null;
  const next = nextHandle?.trim().toLowerCase() ?? null;
  if (prev === next) {
    return { shouldReset: false };
  }
  return {
    shouldReset: true,
    clearSubmissions: true,
    clearNonSolvedUpsolve: true,
    resetSyncState: true,
  };
}

/** Exact copy from SPEC section 12. */
export function formatSourceBanner(lastSuccessAt: string | null, timezone: string): string {
  if (!lastSuccessAt) {
    return "Codeforces isn't answering. Showing cached data. Retrying.";
  }
  const date = new Date(lastSuccessAt);
  let hhmm: string;
  try {
    hhmm = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone,
    }).format(date);
  } catch {
    hhmm = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    }).format(date);
  }
  return `Codeforces isn't answering. Showing data from ${hhmm}. Retrying.`;
}
