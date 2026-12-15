export type TrioSlot = "warmup" | "stretch" | "cses";
export type TrioCfSlot = "warmup" | "stretch";

export interface TrioCfProblem {
  contestId: number;
  index: string;
  name: string;
  rating: number | null;
  tags: readonly string[];
}

export interface TrioCsesProblem {
  taskId: number;
  title: string;
  category: string;
  sortOrder: number;
}

export interface CfTrioProblemRef {
  kind: "codeforces";
  contestId: number;
  index: string;
  name: string;
  rating: number;
  tags: string[];
}

export interface CsesTrioProblemRef {
  kind: "cses";
  taskId: number;
  title: string;
  category: string;
  sortOrder: number;
}

export type TrioProblemRef = CfTrioProblemRef | CsesTrioProblemRef;

export interface TrioSlotState {
  slot: TrioSlot;
  problemRef: TrioProblemRef;
  swapped: boolean;
  completedAt: string | null;
}

export interface TrioRatingRange {
  min: number;
  max: number;
}

export interface BuildDailyTrioInput {
  userId: string;
  day: string;
  cfRating: number | null | undefined;
  defaultRating: number;
  cfProblems: readonly TrioCfProblem[];
  csesProblems: readonly TrioCsesProblem[];
  solvedProblemKeys: ReadonlySet<string>;
  queuedProblemKeys: ReadonlySet<string>;
  completedCsesTaskIds: ReadonlySet<number>;
  yesterdayTags: ReadonlySet<string>;
}

export interface BuildDailyTrioResult {
  warmup: CfTrioProblemRef | null;
  stretch: CfTrioProblemRef | null;
  cses: CsesTrioProblemRef | null;
}

export interface SwapTrioSlotInput {
  userId: string;
  day: string;
  current: TrioSlotState;
  cfRating: number | null | undefined;
  defaultRating: number;
  cfProblems: readonly TrioCfProblem[];
  csesProblems: readonly TrioCsesProblem[];
  solvedProblemKeys: ReadonlySet<string>;
  queuedProblemKeys: ReadonlySet<string>;
  completedCsesTaskIds: ReadonlySet<number>;
  yesterdayTags: ReadonlySet<string>;
  otherSlotProblemKeys: ReadonlySet<string>;
}

export type SwapTrioSlotResult =
  | { ok: true; problemRef: TrioProblemRef }
  | { ok: false; reason: "already_swapped" | "already_completed" | "no_alternative" };

export interface TrioSubmissionForCompletion {
  contestId: number | null;
  problemIndex: string;
  verdict: string | null;
  submittedAt: string;
}

export interface TrioAutoCompletion {
  day: string;
  slot: TrioCfSlot;
  completedAt: string;
}

export const TRIO_MIN_RATING = 800;

export function cfProblemKey(contestId: number, index: string): string {
  return `${String(contestId)}:${index}`;
}

export function getLocalDayString(now: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: timezone,
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function getPreviousDayString(day: string): string {
  const parts = day.split("-").map((v) => Number.parseInt(v, 10));
  const year = parts[0] ?? 2026;
  const month = parts[1] ?? 1;
  const date = parts[2] ?? 1;
  const prev = new Date(Date.UTC(year, month - 1, date - 1));
  const y = String(prev.getUTCFullYear()).padStart(4, "0");
  const m = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const d = String(prev.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function resolveTrioRatingBase(
  cfRating: number | null | undefined,
  defaultRating: number,
): number {
  const raw = cfRating ?? defaultRating;
  const rounded = Math.floor(raw / 100) * 100;
  return Math.max(TRIO_MIN_RATING, rounded);
}

export function getTrioRatingRange(ratingBase: number, slot: TrioCfSlot): TrioRatingRange {
  const r = Math.max(TRIO_MIN_RATING, Math.floor(ratingBase / 100) * 100);
  if (slot === "warmup") {
    return {
      min: Math.max(TRIO_MIN_RATING, r - 300),
      max: Math.max(TRIO_MIN_RATING, r - 200),
    };
  }
  return {
    min: Math.max(TRIO_MIN_RATING, r + 100),
    max: Math.max(TRIO_MIN_RATING, r + 200),
  };
}

/**
 * Deterministic 64-bit string hash (dual FNV-1a with Murmur-style avalanche mixing).
 * Returns a lexicographically sortable 16-char hex string for Rendezvous hashing.
 */
function deterministicHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x7feb352d);
  h1 ^= h1 >>> 15;
  h1 = Math.imul(h1, 0x846ca68b);
  h1 ^= h1 >>> 16;

  h2 ^= h2 >>> 13;
  h2 = Math.imul(h2, 0xc2b2ae35);
  h2 ^= h2 >>> 16;

  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase();
}

function countTagOverlap(tags: readonly string[], forbidden: ReadonlySet<string>): number {
  let overlap = 0;
  for (const tag of tags) {
    if (forbidden.has(normalizeTag(tag))) {
      overlap += 1;
    }
  }
  return overlap;
}

function selectWithTagPreference(
  candidates: readonly (TrioCfProblem & { rating: number })[],
  yesterdayTags: ReadonlySet<string>,
): (TrioCfProblem & { rating: number })[] {
  if (candidates.length === 0 || yesterdayTags.size === 0) {
    return [...candidates];
  }

  const normalizedForbidden = new Set<string>();
  for (const tag of yesterdayTags) {
    normalizedForbidden.add(normalizeTag(tag));
  }

  // Tier 1: zero overlap with yesterday's tags
  const strict = candidates.filter((p) => countTagOverlap(p.tags, normalizedForbidden) === 0);
  if (strict.length > 0) return strict;

  // Tier 2: primary tag not in yesterday's tags with minimum total overlap
  const primarySafe = candidates.filter((p) => {
    const first = p.tags[0];
    return first === undefined || !normalizedForbidden.has(normalizeTag(first));
  });
  const pool = primarySafe.length > 0 ? primarySafe : [...candidates];

  let minOverlap = Number.POSITIVE_INFINITY;
  for (const p of pool) {
    const overlap = countTagOverlap(p.tags, normalizedForbidden);
    if (overlap < minOverlap) minOverlap = overlap;
  }

  return pool.filter((p) => countTagOverlap(p.tags, normalizedForbidden) === minOverlap);
}

function pickSeededCfProblem(
  seedPrefix: string,
  candidates: readonly (TrioCfProblem & { rating: number })[],
): CfTrioProblemRef | null {
  if (candidates.length === 0) return null;

  const sorted = [...candidates].sort((a, b) => {
    if (a.contestId !== b.contestId) return a.contestId - b.contestId;
    return a.index.localeCompare(b.index);
  });

  let best: (TrioCfProblem & { rating: number }) | null = null;
  let bestScore = "";

  for (const item of sorted) {
    const key = cfProblemKey(item.contestId, item.index);
    const score = deterministicHashHex(`${seedPrefix}:${key}`);
    if (best === null || score < bestScore) {
      best = item;
      bestScore = score;
    }
  }

  if (!best) return null;
  return {
    kind: "codeforces",
    contestId: best.contestId,
    index: best.index,
    name: best.name,
    rating: best.rating,
    tags: [...best.tags],
  };
}

function selectCfForSlot(params: {
  userId: string;
  day: string;
  slot: TrioCfSlot;
  variant: "initial" | "swap";
  ratingBase: number;
  cfProblems: readonly TrioCfProblem[];
  excludedKeys: ReadonlySet<string>;
  yesterdayTags: ReadonlySet<string>;
}): CfTrioProblemRef | null {
  const { userId, day, slot, variant, ratingBase, cfProblems, excludedKeys, yesterdayTags } =
    params;
  const target = getTrioRatingRange(ratingBase, slot);

  // Filter globally eligible problems: rated >= 800, not solved, not queued, not excluded.
  const eligible = cfProblems.filter(
    (p): p is TrioCfProblem & { rating: number } =>
      p.rating !== null &&
      p.rating >= TRIO_MIN_RATING &&
      !excludedKeys.has(cfProblemKey(p.contestId, p.index)),
  );

  if (eligible.length === 0) return null;

  const seedPrefix = `${userId}:${day}:${slot}:${variant}`;

  // Try exact target band first; if exhausted, expand outward by 100-point steps (always >= 800).
  for (let delta = 0; delta <= 1000; delta += 100) {
    const bandMin = Math.max(TRIO_MIN_RATING, target.min - delta);
    const bandMax = target.max + delta;
    const inBand = eligible.filter((p) => p.rating >= bandMin && p.rating <= bandMax);
    if (inBand.length === 0) continue;

    const preferred = selectWithTagPreference(inBand, yesterdayTags);
    const picked = pickSeededCfProblem(seedPrefix, preferred);
    if (picked) return picked;
  }

  return pickSeededCfProblem(seedPrefix, selectWithTagPreference(eligible, yesterdayTags));
}

function selectNextCses(
  csesProblems: readonly TrioCsesProblem[],
  completedTaskIds: ReadonlySet<number>,
  afterSortOrder?: number,
): CsesTrioProblemRef | null {
  const sorted = [...csesProblems].sort((a, b) => a.sortOrder - b.sortOrder);
  const next = sorted.find(
    (task) =>
      !completedTaskIds.has(task.taskId) &&
      (afterSortOrder === undefined || task.sortOrder > afterSortOrder),
  );
  if (!next) return null;
  return {
    kind: "cses",
    taskId: next.taskId,
    title: next.title,
    category: next.category,
    sortOrder: next.sortOrder,
  };
}

export function buildDailyTrio(input: BuildDailyTrioInput): BuildDailyTrioResult {
  const ratingBase = resolveTrioRatingBase(input.cfRating, input.defaultRating);
  const excluded = new Set<string>([...input.solvedProblemKeys, ...input.queuedProblemKeys]);

  const warmup = selectCfForSlot({
    userId: input.userId,
    day: input.day,
    slot: "warmup",
    variant: "initial",
    ratingBase,
    cfProblems: input.cfProblems,
    excludedKeys: excluded,
    yesterdayTags: input.yesterdayTags,
  });

  if (warmup) {
    excluded.add(cfProblemKey(warmup.contestId, warmup.index));
  }

  const stretch = selectCfForSlot({
    userId: input.userId,
    day: input.day,
    slot: "stretch",
    variant: "initial",
    ratingBase,
    cfProblems: input.cfProblems,
    excludedKeys: excluded,
    yesterdayTags: input.yesterdayTags,
  });

  const cses = selectNextCses(input.csesProblems, input.completedCsesTaskIds);

  return { warmup, stretch, cses };
}

export function swapTrioSlot(input: SwapTrioSlotInput): SwapTrioSlotResult {
  if (input.current.swapped) {
    return { ok: false, reason: "already_swapped" };
  }
  if (input.current.completedAt !== null) {
    return { ok: false, reason: "already_completed" };
  }

  if (input.current.slot === "cses" && input.current.problemRef.kind === "cses") {
    const nextCses = selectNextCses(
      input.csesProblems,
      input.completedCsesTaskIds,
      input.current.problemRef.sortOrder,
    );
    if (!nextCses) {
      return { ok: false, reason: "no_alternative" };
    }
    return { ok: true, problemRef: nextCses };
  }

  if (
    (input.current.slot === "warmup" || input.current.slot === "stretch") &&
    input.current.problemRef.kind === "codeforces"
  ) {
    const ratingBase = resolveTrioRatingBase(input.cfRating, input.defaultRating);
    const excluded = new Set<string>([
      ...input.solvedProblemKeys,
      ...input.queuedProblemKeys,
      ...input.otherSlotProblemKeys,
      cfProblemKey(input.current.problemRef.contestId, input.current.problemRef.index),
    ]);

    const replacement = selectCfForSlot({
      userId: input.userId,
      day: input.day,
      slot: input.current.slot,
      variant: "swap",
      ratingBase,
      cfProblems: input.cfProblems,
      excludedKeys: excluded,
      yesterdayTags: input.yesterdayTags,
    });

    if (!replacement) {
      return { ok: false, reason: "no_alternative" };
    }

    return { ok: true, problemRef: replacement };
  }

  return { ok: false, reason: "no_alternative" };
}

export function findTrioAutoCompletions(
  slots: readonly (TrioSlotState & { day: string })[],
  submissions: readonly TrioSubmissionForCompletion[],
): TrioAutoCompletion[] {
  const earliestOkByKey = new Map<string, string>();
  for (const sub of submissions) {
    if (sub.verdict !== "OK" || sub.contestId === null) continue;
    const key = cfProblemKey(sub.contestId, sub.problemIndex);
    const existing = earliestOkByKey.get(key);
    if (!existing || sub.submittedAt < existing) {
      earliestOkByKey.set(key, sub.submittedAt);
    }
  }

  const completions: TrioAutoCompletion[] = [];
  for (const row of slots) {
    if (row.completedAt !== null) continue;
    if (row.slot !== "warmup" && row.slot !== "stretch") continue;
    if (row.problemRef.kind !== "codeforces") continue;

    const key = cfProblemKey(row.problemRef.contestId, row.problemRef.index);
    const solvedAt = earliestOkByKey.get(key);
    if (solvedAt) {
      completions.push({
        day: row.day,
        slot: row.slot,
        completedAt: solvedAt,
      });
    }
  }

  return completions;
}

export function isTrioComplete(slots: readonly TrioSlotState[]): boolean {
  const required: TrioSlot[] = ["warmup", "stretch", "cses"];
  const bySlot = new Map(slots.map((s) => [s.slot, s]));
  return required.every((slot) => {
    const row = bySlot.get(slot);
    return row !== undefined && row.completedAt !== null;
  });
}

export function extractTagsFromTrioRefs(refs: readonly TrioProblemRef[]): Set<string> {
  const tags = new Set<string>();
  for (const ref of refs) {
    if (ref.kind === "codeforces") {
      for (const tag of ref.tags) {
        tags.add(normalizeTag(tag));
      }
    }
  }
  return tags;
}
