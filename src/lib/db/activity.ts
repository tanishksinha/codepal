import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActivitySource, ProtectionKind } from "@/config/activity";
import {
  computeStreak,
  deriveCodeforcesEvents,
  getEligibleFreezeDays,
  localDay,
  summarizeActivityByDay,
  type ActivityDaySummary,
  type CfProblemInfoForActivity,
  type CfRatedContestForActivity,
  type CfSubmissionForActivity,
  type StreakProtectionInput,
  type StreakSummary,
} from "@/lib/activity";
import type { Database, Json } from "@/lib/db/types";
import { getCachedCfUserRating } from "@/lib/integrations/codeforces/server";
import type { CfRatingChange } from "@/lib/integrations/codeforces/schemas";
import { FakeClock } from "@/lib/net/clock";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface ActivityEventView {
  id: string;
  source: ActivitySource;
  day: string;
  points: number;
  kind: string;
  ref: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface StreakProtectionView {
  id: string;
  kind: ProtectionKind;
  startDay: string;
  endDay: string | null;
  note: string | null;
  createdAt: string;
}

export interface GithubSyncStateView {
  status: string;
  lastSyncedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface ActivitySnapshot {
  today: string;
  timezone: string;
  events: ActivityEventView[];
  protections: StreakProtectionView[];
  summary: ActivityDaySummary;
  streak: StreakSummary;
  eligibleFreezeDays: string[];
  availableYears: number[];
  githubSync: GithubSyncStateView | null;
}

export interface SidebarStreakBadge {
  currentStreak: number;
  freezesLeftThisMonth: number;
  atRisk: boolean;
  examModeActive: boolean;
  todayPoints: number;
}

function asRecord(value: Json | null): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }
  return {};
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Lightweight streak summary for the persistent AppShell sidebar and exam-mode indicator.
 */
export async function getUserStreakBadge(
  supabase: SupabaseClient<Database>,
  userId: string,
  timezone: string,
  now: Date = new Date(),
): Promise<SidebarStreakBadge> {
  const [eventsRes, protRes] = await Promise.all([
    supabase
      .from("activity_events")
      .select("source, day, points")
      .eq("user_id", userId)
      .order("day", { ascending: false })
      .limit(2000),
    supabase
      .from("streak_protections")
      .select("kind, start_day, end_day")
      .eq("user_id", userId)
      .order("start_day", { ascending: false })
      .limit(200),
  ]);

  const events = (eventsRes.data ?? []).map((r) => ({
    source: r.source as ActivitySource,
    day: r.day,
    points: r.points,
  }));
  const protections: StreakProtectionInput[] = (protRes.data ?? []).map((p) => ({
    kind: p.kind as ProtectionKind,
    startDay: p.start_day,
    endDay: p.end_day,
  }));

  const summary = summarizeActivityByDay(events);
  const streak = computeStreak({
    totalsByDay: summary.totalsByDay,
    protections,
    clock: new FakeClock(now.getTime()),
    timezone,
  });

  return {
    currentStreak: streak.currentStreak,
    freezesLeftThisMonth: streak.freezesLeftThisMonth,
    atRisk: streak.atRisk,
    examModeActive: streak.examModeActive,
    todayPoints: streak.todayPoints,
  };
}

/**
 * Full activity snapshot for /activity and /today heatmaps.
 */
export async function getUserActivitySnapshot(
  supabase: SupabaseClient<Database>,
  userId: string,
  timezone: string,
  now: Date = new Date(),
): Promise<ActivitySnapshot> {
  const [eventsRes, protRes, ghSyncRes] = await Promise.all([
    supabase
      .from("activity_events")
      .select("id, source, day, points, kind, ref, meta, created_at")
      .eq("user_id", userId)
      .order("day", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(5000),
    supabase
      .from("streak_protections")
      .select("id, kind, start_day, end_day, note, created_at")
      .eq("user_id", userId)
      .order("start_day", { ascending: false })
      .limit(500),
    supabase
      .from("sync_state")
      .select("status, last_synced_at, last_success_at, last_error")
      .eq("user_id", userId)
      .eq("source", "github")
      .maybeSingle(),
  ]);

  const events: ActivityEventView[] = (eventsRes.data ?? []).map((row) => ({
    id: row.id,
    source: row.source as ActivitySource,
    day: row.day,
    points: row.points,
    kind: row.kind,
    ref: row.ref,
    meta: asRecord(row.meta),
    createdAt: row.created_at,
  }));

  const protections: StreakProtectionView[] = (protRes.data ?? []).map((p) => ({
    id: p.id,
    kind: p.kind as ProtectionKind,
    startDay: p.start_day,
    endDay: p.end_day,
    note: p.note,
    createdAt: p.created_at,
  }));

  const clock = new FakeClock(now.getTime());
  const today = localDay(now.getTime(), timezone);
  const summary = summarizeActivityByDay(events);
  const streak = computeStreak({
    totalsByDay: summary.totalsByDay,
    protections,
    clock,
    timezone,
  });
  const eligibleFreezeDays = getEligibleFreezeDays({
    totalsByDay: summary.totalsByDay,
    protections,
    clock,
    timezone,
  });

  const currentYear = Number.parseInt(today.slice(0, 4), 10);
  const yearSet = new Set<number>([currentYear]);
  for (const ev of events) {
    const y = Number.parseInt(ev.day.slice(0, 4), 10);
    if (Number.isFinite(y)) yearSet.add(y);
  }
  const availableYears = [...yearSet].sort((a, b) => b - a);

  const githubSync: GithubSyncStateView | null = ghSyncRes.data
    ? {
        status: ghSyncRes.data.status,
        lastSyncedAt: ghSyncRes.data.last_synced_at,
        lastSuccessAt: ghSyncRes.data.last_success_at,
        lastError: ghSyncRes.data.last_error,
      }
    : null;

  return {
    today,
    timezone,
    events,
    protections,
    summary,
    streak,
    eligibleFreezeDays,
    availableYears,
    githubSync,
  };
}

/**
 * Rebuilds all Codeforces activity_events for `userId` from stored cf_submissions,
 * cf_problems, cf_contests, and user.rating. Idempotent and safe to run after every
 * sync slice or timezone change.
 */
export async function rebuildCodeforcesActivity(
  userId: string,
  options: { ratingChanges?: readonly CfRatingChange[] } = {},
): Promise<number> {
  const admin = createSupabaseAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("timezone, cf_handle")
    .eq("id", userId)
    .maybeSingle();

  if (!profile) return 0;

  if (!profile.cf_handle) {
    await admin.from("activity_events").delete().eq("user_id", userId).eq("source", "codeforces");
    return 0;
  }

  // Page through all OK submissions (PostgREST caps single responses at 1000 rows).
  const submissions: CfSubmissionForActivity[] = [];
  const PAGE = 1000;
  for (let offset = 0; offset < 50_000; offset += PAGE) {
    const { data, error } = await admin
      .from("cf_submissions")
      .select("submission_id, contest_id, problem_index, verdict, submitted_at")
      .eq("user_id", userId)
      .eq("verdict", "OK")
      .order("submission_id", { ascending: true })
      .range(offset, offset + PAGE - 1);

    if (error || data.length === 0) break;
    for (const row of data) {
      submissions.push({
        submissionId: row.submission_id,
        contestId: row.contest_id,
        problemIndex: row.problem_index,
        verdict: row.verdict,
        submittedAt: row.submitted_at,
      });
    }
    if (data.length < PAGE) break;
  }

  // Load problem ratings for all distinct contest IDs referenced by OK submissions.
  const contestIds = [
    ...new Set(submissions.map((s) => s.contestId).filter((cid): cid is number => cid !== null)),
  ];

  const problemsByKey = new Map<string, CfProblemInfoForActivity>();
  for (const batch of chunkArray(contestIds, 200)) {
    const { data: probRows } = await admin
      .from("cf_problems")
      .select("contest_id, index, name, rating")
      .in("contest_id", batch);

    for (const p of probRows ?? []) {
      problemsByKey.set(`${String(p.contest_id)}:${p.index}`, {
        name: p.name,
        rating: p.rating,
      });
    }
  }

  // Resolve rated contests from passed-in ratingChanges or 1-hour cached user.rating.
  let ratingChanges: readonly CfRatingChange[] = options.ratingChanges ?? [];
  if (options.ratingChanges === undefined) {
    try {
      const cached = await getCachedCfUserRating(profile.cf_handle);
      ratingChanges = cached.value;
    } catch {
      // Non-fatal: still rebuild solve points even if user.rating is temporarily unreachable.
      ratingChanges = [];
    }
  }

  const ratedContestIds = [...new Set(ratingChanges.map((r) => r.contestId))];
  const contestStartById = new Map<number, string>();
  for (const batch of chunkArray(ratedContestIds, 200)) {
    const { data: contestRows } = await admin
      .from("cf_contests")
      .select("id, start_time")
      .in("id", batch);
    for (const c of contestRows ?? []) {
      if (c.start_time) {
        contestStartById.set(c.id, c.start_time);
      }
    }
  }

  const ratedContests: CfRatedContestForActivity[] = ratingChanges.map((rc) => ({
    contestId: rc.contestId,
    contestName: rc.contestName,
    eventTimeIso:
      contestStartById.get(rc.contestId) ??
      new Date(rc.ratingUpdateTimeSeconds * 1000).toISOString(),
  }));

  const derived = deriveCodeforcesEvents({
    submissions,
    problemsByKey,
    ratedContests,
    timezone: profile.timezone,
  });

  for (const batch of chunkArray(derived, 500)) {
    const rows = batch.map((ev) => ({
      user_id: userId,
      source: ev.source,
      day: ev.day,
      points: ev.points,
      kind: ev.kind,
      ref: ev.ref,
      meta: ev.meta as NonNullable<Json>,
    }));
    const { error } = await admin
      .from("activity_events")
      .upsert(rows, { onConflict: "user_id,source,ref" });
    if (error) {
      throw new Error(`Failed to upsert Codeforces activity_events: ${error.message}`);
    }
  }

  return derived.length;
}
