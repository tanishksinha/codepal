import "server-only";
import { rebuildCodeforcesActivity } from "@/lib/db/activity";
import { reconcileUserDailyTrio } from "@/lib/db/trio";
import type { Json } from "@/lib/db/types";
import {
  CfHandleNotFoundError,
  CfRateLimitedError,
  CfUnavailableError,
  type CfRatingChange,
} from "@/lib/integrations/codeforces";
import {
  CF_CACHE_TTL_SECONDS,
  getCachedCfUserInfo,
  getCachedCfUserRating,
  getCodeforcesClient,
  isSharedCacheFresh,
  markSharedCacheFresh,
} from "@/lib/integrations/codeforces/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  reconcileUpsolveQueue,
  resolveEffectiveRating,
  selectUpsolveCandidates,
  type UpsolveContest,
  type UpsolveExistingItem,
  type UpsolveProblem,
  type UpsolveStatus,
  type UpsolveSubmission,
} from "@/lib/upsolve";
import {
  INITIAL_SYNC_CURSOR,
  nextSyncCursor,
  parseSyncCursor,
  type SyncCursor,
} from "./state-machine";

const SOURCE = "codeforces";
const LEASE_MS = 65_000;
const FIRST_SYNC_PAGE_SIZE = 500;
const INCREMENTAL_PAGE_SIZE = 100;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function syncSharedContests(force = false): Promise<number> {
  const admin = createSupabaseAdminClient();
  if (!force && (await isSharedCacheFresh("contests", CF_CACHE_TTL_SECONDS.contestList))) {
    const { count } = await admin.from("cf_contests").select("id", { count: "exact", head: true });
    if ((count ?? 0) > 0) return count ?? 0;
  }

  const client = getCodeforcesClient();
  const contests = await client.contestList();

  const rows = contests.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    phase: c.phase,
    start_time:
      c.startTimeSeconds !== undefined ? new Date(c.startTimeSeconds * 1000).toISOString() : null,
    duration_seconds: c.durationSeconds,
  }));

  for (const batch of chunkArray(rows, 500)) {
    const { error } = await admin.from("cf_contests").upsert(batch, { onConflict: "id" });
    if (error) throw new Error(`Failed to upsert cf_contests: ${error.message}`);
  }

  await markSharedCacheFresh("contests", CF_CACHE_TTL_SECONDS.contestList);
  return rows.length;
}

export async function syncSharedProblems(force = false): Promise<number> {
  const admin = createSupabaseAdminClient();
  if (!force && (await isSharedCacheFresh("problems", CF_CACHE_TTL_SECONDS.problemsetProblems))) {
    const { count } = await admin
      .from("cf_problems")
      .select("contest_id", { count: "exact", head: true });
    if ((count ?? 0) > 0) return count ?? 0;
  }

  const client = getCodeforcesClient();
  const problemset = await client.problemsetProblems();

  const rows = problemset.problems
    .filter((p): p is typeof p & { contestId: number } => p.contestId !== undefined)
    .map((p) => ({
      contest_id: p.contestId,
      index: p.index,
      name: p.name,
      rating: p.rating ?? null,
      tags: p.tags,
    }));

  for (const batch of chunkArray(rows, 500)) {
    const { error } = await admin
      .from("cf_problems")
      .upsert(batch, { onConflict: "contest_id,index" });
    if (error) throw new Error(`Failed to upsert cf_problems: ${error.message}`);
  }

  await markSharedCacheFresh("problems", CF_CACHE_TTL_SECONDS.problemsetProblems);
  return rows.length;
}

export async function reconcileUserUpsolve(userId: string): Promise<void> {
  const admin = createSupabaseAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("cf_rating, default_rating, upsolve_window, upsolve_history_days, include_virtual")
    .eq("id", userId)
    .maybeSingle();

  if (!profile) return;

  const { data: subRows } = await admin
    .from("cf_submissions")
    .select(
      "submission_id, contest_id, problem_index, problem_name, verdict, participant_type, is_team, submitted_at",
    )
    .eq("user_id", userId);

  const submissions: UpsolveSubmission[] = (subRows ?? []).map((s) => ({
    submissionId: s.submission_id,
    contestId: s.contest_id,
    problemIndex: s.problem_index,
    problemName: s.problem_name,
    verdict: s.verdict,
    participantType: s.participant_type,
    isTeam: s.is_team,
    submittedAt: s.submitted_at,
  }));

  const { data: existingRows } = await admin
    .from("upsolve_items")
    .select("id, contest_id, problem_index, status, attempt_verdict, priority, notes")
    .eq("user_id", userId);

  const existing: UpsolveExistingItem[] = (existingRows ?? []).map((item) => ({
    id: item.id,
    contestId: item.contest_id,
    problemIndex: item.problem_index,
    status: item.status as UpsolveStatus,
    attemptVerdict: item.attempt_verdict,
    priority: item.priority,
    notes: item.notes,
  }));

  const contestIds = new Set<number>();
  for (const s of submissions) {
    if (s.contestId !== null) contestIds.add(s.contestId);
  }
  for (const e of existing) {
    contestIds.add(e.contestId);
  }

  if (contestIds.size === 0) return;

  const idList = [...contestIds];
  const contests: UpsolveContest[] = [];
  const problems: UpsolveProblem[] = [];

  for (const batch of chunkArray(idList, 200)) {
    const [cRes, pRes] = await Promise.all([
      admin
        .from("cf_contests")
        .select("id, name, phase, start_time, duration_seconds")
        .in("id", batch),
      admin
        .from("cf_problems")
        .select("contest_id, index, name, rating, tags")
        .in("contest_id", batch),
    ]);
    for (const c of cRes.data ?? []) {
      contests.push({
        id: c.id,
        name: c.name,
        phase: c.phase,
        startTime: c.start_time,
        durationSeconds: c.duration_seconds,
      });
    }
    for (const p of pRes.data ?? []) {
      problems.push({
        contestId: p.contest_id,
        index: p.index,
        name: p.name,
        rating: p.rating,
        tags: p.tags,
      });
    }
  }

  const currentRating = resolveEffectiveRating(null, profile.cf_rating, profile.default_rating);
  const settings = {
    upsolveWindow: profile.upsolve_window,
    upsolveHistoryDays: profile.upsolve_history_days,
    includeVirtual: profile.include_virtual,
    defaultRating: profile.default_rating,
  };

  const candidates = selectUpsolveCandidates({
    submissions,
    contests,
    problems,
    currentRating,
    settings,
  });

  const plan = reconcileUpsolveQueue({
    existing,
    candidates,
    submissions,
    contests,
    problems,
    currentRating,
    settings,
  });

  if (plan.inserts.length > 0) {
    const insertRows = plan.inserts.map((c) => ({
      user_id: userId,
      contest_id: c.contestId,
      problem_index: c.problemIndex,
      status: "pending" as const,
      attempt_verdict: c.attemptVerdict,
      priority: c.priority,
    }));
    await admin.from("upsolve_items").upsert(insertRows, {
      onConflict: "user_id,contest_id,problem_index",
      ignoreDuplicates: true,
    });
  }

  for (const upd of plan.updates) {
    await admin
      .from("upsolve_items")
      .update({ priority: upd.priority, attempt_verdict: upd.attemptVerdict })
      .eq("id", upd.id)
      .eq("user_id", userId);
  }

  for (const auto of plan.autoSolves) {
    await admin
      .from("upsolve_items")
      .update({ status: "solved", solved_at: auto.solvedAt })
      .eq("id", auto.id)
      .eq("user_id", userId);
  }

  if (plan.removals.length > 0) {
    await admin.from("upsolve_items").delete().in("id", plan.removals).eq("user_id", userId);
  }
}

export interface AcquiredSyncLease {
  outcome: "acquired";
  handle: string | null;
  cursor: SyncCursor;
  leaseUntil: string;
}

export type AcquireSyncLeaseResult =
  | AcquiredSyncLease
  | {
      outcome: "skipped_fresh";
      cursor: SyncCursor | null;
      lastSyncedAt: string | null;
      errorCode: null;
    }
  | { outcome: "skipped_locked"; cursor: SyncCursor | null; errorCode: null }
  | { outcome: "error"; cursor: null; errorCode: string };

export interface RunSyncSliceOptions {
  budgetMs?: number;
  force?: boolean;
  pageSize?: number;
  preacquiredLease?: AcquiredSyncLease;
}

export interface RunSyncSliceResult {
  outcome: "completed" | "partial" | "skipped_fresh" | "skipped_locked" | "error";
  cursor: SyncCursor | null;
  errorCode: string | null;
}

async function saveSyncState(
  userId: string,
  patch: {
    status: "idle" | "running" | "error";
    cursor: SyncCursor;
    lease_until: string | null;
    last_synced_at?: string;
    last_success_at?: string;
    last_error?: string | null;
  },
): Promise<void> {
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("sync_state").upsert(
    {
      user_id: userId,
      source: SOURCE,
      ...patch,
      cursor: patch.cursor as unknown as NonNullable<Json>,
    },
    { onConflict: "user_id,source" },
  );
  if (error) {
    throw new Error(`Failed to persist sync_state: ${error.message}`);
  }
}

/**
 * Synchronously validates freshness/lock state and writes status='running' + a live lease
 * into sync_state so callers (such as POST /api/sync) can return 202 without any race window
 * where a subsequent GET /api/sync observes stale 'idle' before after() begins.
 */
export async function acquireCodeforcesSyncLease(
  userId: string,
  options: { force?: boolean } = {},
): Promise<AcquireSyncLeaseResult> {
  const admin = createSupabaseAdminClient();
  const force = options.force ?? false;

  const { data: profile } = await admin
    .from("profiles")
    .select("cf_handle, default_rating")
    .eq("id", userId)
    .maybeSingle();

  if (!profile) {
    return { outcome: "error", cursor: null, errorCode: "profile_not_found" };
  }

  const { data: existingState } = await admin
    .from("sync_state")
    .select("status, last_synced_at, last_success_at, cursor, lease_until")
    .eq("user_id", userId)
    .eq("source", SOURCE)
    .maybeSingle();

  const now = new Date();
  if (existingState?.lease_until && new Date(existingState.lease_until).getTime() > now.getTime()) {
    return {
      outcome: "skipped_locked",
      cursor: parseSyncCursor(existingState.cursor),
      errorCode: null,
    };
  }

  const isResuming = existingState?.status === "running";
  if (
    !force &&
    !isResuming &&
    existingState?.last_synced_at &&
    now.getTime() - new Date(existingState.last_synced_at).getTime() <
      CF_CACHE_TTL_SECONDS.userStatus * 1000
  ) {
    const contestsFresh = await isSharedCacheFresh("contests", CF_CACHE_TTL_SECONDS.contestList);
    if (contestsFresh) {
      return {
        outcome: "skipped_fresh",
        cursor: parseSyncCursor(existingState.cursor),
        lastSyncedAt: existingState.last_synced_at,
        errorCode: null,
      };
    }
  }

  const savedCursor = parseSyncCursor(existingState?.cursor);
  let cursor: SyncCursor;
  if (
    isResuming &&
    savedCursor &&
    savedCursor.step !== "done" &&
    savedCursor.handle === profile.cf_handle
  ) {
    cursor = savedCursor;
  } else {
    const { data: maxSub } = await admin
      .from("cf_submissions")
      .select("submission_id")
      .eq("user_id", userId)
      .order("submission_id", { ascending: false })
      .limit(1)
      .maybeSingle();
    cursor = INITIAL_SYNC_CURSOR(profile.cf_handle, maxSub?.submission_id ?? null);
  }

  const leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
  await saveSyncState(userId, {
    status: "running",
    cursor,
    lease_until: leaseUntil,
  });

  return {
    outcome: "acquired",
    handle: profile.cf_handle,
    cursor,
    leaseUntil,
  };
}

/**
 * Resumable Codeforces sync slice.
 * Acquires a time-bounded lease in sync_state (or reuses a synchronously pre-acquired lease),
 * advances step-by-step within `budgetMs`, persists progress after every API call, and reconciles
 * the upsolve queue after each submission page.
 */
export async function runCodeforcesSyncSlice(
  userId: string,
  options: RunSyncSliceOptions = {},
): Promise<RunSyncSliceResult> {
  const admin = createSupabaseAdminClient();
  const startedAt = Date.now();
  const budgetMs = options.budgetMs ?? 42_000;
  const force = options.force ?? false;

  const lease = options.preacquiredLease ?? (await acquireCodeforcesSyncLease(userId, { force }));
  if (lease.outcome !== "acquired") {
    return {
      outcome: lease.outcome,
      cursor: lease.cursor,
      errorCode: lease.errorCode,
    };
  }

  const cfHandle = lease.handle;
  let cursor = lease.cursor;
  let fetchedRatingChanges: readonly CfRatingChange[] | undefined;

  const client = getCodeforcesClient();

  try {
    while (cursor.step !== "done") {
      if (Date.now() - startedAt >= budgetMs) {
        await saveSyncState(userId, {
          status: "running",
          cursor,
          lease_until: null,
        });
        return { outcome: "partial", cursor, errorCode: null };
      }

      if (cursor.step === "contests") {
        const contestCount = await syncSharedContests(force);
        cursor = nextSyncCursor(cursor, { kind: "contests_done", contestCount });
        await saveSyncState(userId, {
          status: "running",
          cursor,
          lease_until: new Date(Date.now() + LEASE_MS).toISOString(),
        });
        continue;
      }

      if (cursor.step === "user" && cursor.handle) {
        const infoRes = await getCachedCfUserInfo(cursor.handle);
        const ratingRes = await getCachedCfUserRating(cursor.handle);
        const ratings = ratingRes.value;
        fetchedRatingChanges = ratings;
        const latestChange = ratings.length > 0 ? ratings[ratings.length - 1] : undefined;
        const effectiveRating = latestChange?.newRating ?? infoRes.value.rating ?? null;

        await admin
          .from("profiles")
          .update({
            cf_rating: effectiveRating,
            cf_max_rating: infoRes.value.maxRating ?? null,
            cf_rank: infoRes.value.rank ?? null,
            cf_avatar: infoRes.value.avatar ?? null,
          })
          .eq("id", userId);

        cursor = nextSyncCursor(cursor, { kind: "user_done" });
        await saveSyncState(userId, {
          status: "running",
          cursor,
          lease_until: new Date(Date.now() + LEASE_MS).toISOString(),
        });
        continue;
      }

      if (cursor.step === "problems") {
        const problemCount = await syncSharedProblems(false);
        cursor = nextSyncCursor(cursor, { kind: "problems_done", problemCount });
        await saveSyncState(userId, {
          status: "running",
          cursor,
          lease_until: new Date(Date.now() + LEASE_MS).toISOString(),
        });
        continue;
      }

      if (cursor.step === "submissions" && cursor.handle) {
        const pageSize =
          options.pageSize ??
          (cursor.stopAtId !== null ? INCREMENTAL_PAGE_SIZE : FIRST_SYNC_PAGE_SIZE);
        const page = await client.userStatus(cursor.handle, cursor.from, pageSize);

        let reachedStopId = false;
        const toStore = [];
        for (const sub of page) {
          if (cursor.stopAtId !== null && sub.id <= cursor.stopAtId) {
            reachedStopId = true;
            break;
          }
          toStore.push(sub);
        }

        if (toStore.length > 0) {
          // Ensure problem entries exist even for very recent contests not yet in problemset.problems.
          const extraProblems = new Map<
            string,
            {
              contest_id: number;
              index: string;
              name: string;
              rating: number | null;
              tags: string[];
            }
          >();
          for (const sub of toStore) {
            const cid = sub.problem.contestId ?? sub.contestId;
            if (cid !== undefined) {
              const key = `${String(cid)}:${sub.problem.index}`;
              if (!extraProblems.has(key)) {
                extraProblems.set(key, {
                  contest_id: cid,
                  index: sub.problem.index,
                  name: sub.problem.name,
                  rating: sub.problem.rating ?? null,
                  tags: sub.problem.tags,
                });
              }
            }
          }
          if (extraProblems.size > 0) {
            await admin.from("cf_problems").upsert([...extraProblems.values()], {
              onConflict: "contest_id,index",
              ignoreDuplicates: true,
            });
          }

          const submissionRows = toStore.map((sub) => ({
            user_id: userId,
            submission_id: sub.id,
            contest_id: sub.contestId ?? sub.problem.contestId ?? null,
            problem_index: sub.problem.index,
            problem_name: sub.problem.name,
            verdict: sub.verdict ?? null,
            participant_type: sub.author.participantType,
            is_team: sub.author.teamId !== undefined || sub.author.members.length > 1,
            submitted_at: new Date(sub.creationTimeSeconds * 1000).toISOString(),
          }));

          for (const batch of chunkArray(submissionRows, 500)) {
            const { error } = await admin
              .from("cf_submissions")
              .upsert(batch, { onConflict: "user_id,submission_id" });
            if (error) throw new Error(`Failed to upsert cf_submissions: ${error.message}`);
          }

          // Reconcile immediately after each page so partial queue & trio data is visible right away.
          await reconcileUserUpsolve(userId);
          await reconcileUserDailyTrio(userId);
        }

        const newestSeenId = page[0]?.id ?? null;
        cursor = nextSyncCursor(cursor, {
          kind: "submissions_page",
          receivedCount: page.length,
          pageSize,
          reachedStopId,
          newestSeenId,
        });

        await saveSyncState(userId, {
          status: "running",
          cursor,
          lease_until: new Date(Date.now() + LEASE_MS).toISOString(),
        });
        continue;
      }

      // Defensive break for unreachable state
      cursor = { ...cursor, step: "done" };
    }

    if (cfHandle) {
      await reconcileUserUpsolve(userId);
      await reconcileUserDailyTrio(userId);
      await rebuildCodeforcesActivity(userId, { ratingChanges: fetchedRatingChanges });
    }

    const doneIso = new Date().toISOString();
    await saveSyncState(userId, {
      status: "idle",
      cursor,
      lease_until: null,
      last_synced_at: doneIso,
      last_success_at: doneIso,
      last_error: null,
    });

    return { outcome: "completed", cursor, errorCode: null };
  } catch (error) {
    const errorCode =
      error instanceof CfHandleNotFoundError
        ? "handle_not_found"
        : error instanceof CfRateLimitedError || error instanceof CfUnavailableError
          ? "codeforces_unavailable"
          : "sync_failed";

    await saveSyncState(userId, {
      status: "error",
      cursor,
      lease_until: null,
      last_error: errorCode,
    });

    return { outcome: "error", cursor, errorCode };
  }
}
