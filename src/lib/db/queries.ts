import "server-only";
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isUpsolveItemVisible, type UpsolveStatus } from "@/lib/upsolve";

export interface UpcomingContestRow {
  id: number;
  name: string;
  type: string;
  phase: string;
  startTime: string;
  durationSeconds: number;
}

export interface UpsolveItemView {
  id: string;
  contestId: number;
  contestName: string;
  contestEndTime: string;
  problemIndex: string;
  problemName: string;
  rating: number | null;
  tags: string[];
  status: UpsolveStatus;
  attemptVerdict: string | null;
  priority: number;
  snoozedUntil: string | null;
  solvedAt: string | null;
  notes: string;
  createdAt: string;
}

export interface SyncStatusSnapshot {
  status: "idle" | "running" | "error";
  lastSyncedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  cursor: unknown;
  leaseUntil: string | null;
}

export async function getUpcomingContests(
  supabase: SupabaseClient<Database>,
): Promise<UpcomingContestRow[]> {
  const { data, error } = await supabase
    .from("cf_contests")
    .select("id, name, type, phase, start_time, duration_seconds")
    .eq("phase", "BEFORE")
    .not("start_time", "is", null)
    .order("start_time", { ascending: true })
    .limit(50);

  if (error) return [];

  return data.flatMap((row) =>
    row.start_time
      ? [
          {
            id: row.id,
            name: row.name,
            type: row.type,
            phase: row.phase,
            startTime: row.start_time,
            durationSeconds: row.duration_seconds,
          },
        ]
      : [],
  );
}

export async function getUpsolveItemsView(
  supabase: SupabaseClient<Database>,
  userId: string,
  now: Date = new Date(),
): Promise<UpsolveItemView[]> {
  const { data: items, error } = await supabase
    .from("upsolve_items")
    .select(
      "id, contest_id, problem_index, status, attempt_verdict, priority, snoozed_until, solved_at, notes, created_at",
    )
    .eq("user_id", userId)
    .in("status", ["pending", "snoozed"])
    .order("priority", { ascending: false });

  if (error || items.length === 0) return [];

  const visibleItems = items.filter((item) =>
    isUpsolveItemVisible(item.status as UpsolveStatus, item.snoozed_until, now),
  );
  if (visibleItems.length === 0) return [];

  const contestIds = [...new Set(visibleItems.map((i) => i.contest_id))];

  const [contestsRes, problemsRes] = await Promise.all([
    supabase
      .from("cf_contests")
      .select("id, name, start_time, duration_seconds")
      .in("id", contestIds),
    supabase
      .from("cf_problems")
      .select("contest_id, index, name, rating, tags")
      .in("contest_id", contestIds),
  ]);

  const contestMap = new Map((contestsRes.data ?? []).map((c) => [c.id, c]));
  const problemMap = new Map(
    (problemsRes.data ?? []).map((p) => [`${String(p.contest_id)}:${p.index}`, p]),
  );

  return visibleItems.map((item) => {
    const contest = contestMap.get(item.contest_id);
    const problem = problemMap.get(`${String(item.contest_id)}:${item.problem_index}`);
    const endMs = contest?.start_time
      ? new Date(contest.start_time).getTime() + contest.duration_seconds * 1000
      : new Date(item.created_at).getTime();

    return {
      id: item.id,
      contestId: item.contest_id,
      contestName: contest?.name ?? `Contest ${String(item.contest_id)}`,
      contestEndTime: new Date(endMs).toISOString(),
      problemIndex: item.problem_index,
      problemName: problem?.name ?? `Problem ${item.problem_index}`,
      rating: problem?.rating ?? null,
      tags: problem?.tags ?? [],
      status: item.status as UpsolveStatus,
      attemptVerdict: item.attempt_verdict,
      priority: item.priority,
      snoozedUntil: item.snoozed_until,
      solvedAt: item.solved_at,
      notes: item.notes,
      createdAt: item.created_at,
    };
  });
}

export async function getCfSyncState(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<SyncStatusSnapshot | null> {
  const { data } = await supabase
    .from("sync_state")
    .select("status, last_synced_at, last_success_at, last_error, cursor, lease_until")
    .eq("user_id", userId)
    .eq("source", "codeforces")
    .maybeSingle();

  if (!data) return null;
  return {
    status: data.status as "idle" | "running" | "error",
    lastSyncedAt: data.last_synced_at,
    lastSuccessAt: data.last_success_at,
    lastError: data.last_error,
    cursor: data.cursor,
    leaseUntil: data.lease_until,
  };
}

/** Ensures the signed-in user has a personal 32-byte ICS feed token. */
export async function getOrCreateIcsToken(userId: string): Promise<string> {
  const admin = createSupabaseAdminClient();
  const { data: existing } = await admin
    .from("ics_tokens")
    .select("token")
    .eq("user_id", userId)
    .maybeSingle();

  if (existing?.token) return existing.token;

  const token = crypto.randomBytes(32).toString("base64url");
  const { data: inserted, error } = await admin
    .from("ics_tokens")
    .upsert({ user_id: userId, token }, { onConflict: "user_id", ignoreDuplicates: true })
    .select("token")
    .maybeSingle();

  if (inserted?.token) return inserted.token;
  if (error) {
    const { data: retry } = await admin
      .from("ics_tokens")
      .select("token")
      .eq("user_id", userId)
      .maybeSingle();
    if (retry?.token) return retry.token;
  }
  return token;
}
