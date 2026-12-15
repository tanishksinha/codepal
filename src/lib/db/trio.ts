import "server-only";
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getUpcomingContests, getUpsolveItemsView } from "@/lib/db/queries";
import type { Database, Json } from "@/lib/db/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  buildDailyTrio,
  cfProblemKey,
  extractTagsFromTrioRefs,
  findTrioAutoCompletions,
  getLocalDayString,
  getPreviousDayString,
  getTrioRatingRange,
  resolveTrioRatingBase,
  type TrioCfProblem,
  type TrioCsesProblem,
  type TrioProblemRef,
  type TrioSlot,
  type TrioSlotState,
} from "@/lib/trio";

const CfProblemRefSchema = z.object({
  kind: z.literal("codeforces"),
  contestId: z.number().int().positive(),
  index: z.string().min(1).max(10),
  name: z.string().min(1),
  rating: z.number().int().min(800),
  tags: z.array(z.string()),
});

const CsesProblemRefSchema = z.object({
  kind: z.literal("cses"),
  taskId: z.number().int().positive(),
  title: z.string().min(1),
  category: z.string().min(1),
  sortOrder: z.number().int().positive(),
});

export const TrioProblemRefSchema = z.discriminatedUnion("kind", [
  CfProblemRefSchema,
  CsesProblemRefSchema,
]);

export interface DailyTrioSlotView {
  day: string;
  slot: TrioSlot;
  problemRef: TrioProblemRef;
  swapped: boolean;
  completedAt: string | null;
}

export interface DailyTrioBundle {
  day: string;
  ratingBase: number;
  showTrioTags: boolean;
  slots: DailyTrioSlotView[];
}

const SLOT_ORDER: Record<TrioSlot, number> = {
  warmup: 0,
  stretch: 1,
  cses: 2,
};

function parseTrioRows(
  rows: ReadonlyArray<{
    day: string;
    slot: string;
    problem_ref: Json;
    swapped: boolean;
    completed_at: string | null;
  }>,
): DailyTrioSlotView[] {
  const parsed: DailyTrioSlotView[] = [];
  for (const row of rows) {
    if (row.slot !== "warmup" && row.slot !== "stretch" && row.slot !== "cses") continue;
    const ref = TrioProblemRefSchema.safeParse(row.problem_ref);
    if (!ref.success) continue;
    parsed.push({
      day: row.day,
      slot: row.slot,
      problemRef: ref.data,
      swapped: row.swapped,
      completedAt: row.completed_at,
    });
  }
  parsed.sort((a, b) => SLOT_ORDER[a.slot] - SLOT_ORDER[b.slot]);
  return parsed;
}

export async function fetchCfProblemsForTrio(ratingBase: number): Promise<TrioCfProblem[]> {
  const admin = createSupabaseAdminClient();
  const warmupRange = getTrioRatingRange(ratingBase, "warmup");
  const stretchRange = getTrioRatingRange(ratingBase, "stretch");

  // Query each target band separately to stay safely below PostgREST's 1000-row cap.
  const [warmupRes, stretchRes] = await Promise.all([
    admin
      .from("cf_problems")
      .select("contest_id, index, name, rating, tags")
      .gte("rating", warmupRange.min)
      .lte("rating", warmupRange.max)
      .order("contest_id", { ascending: true })
      .order("index", { ascending: true })
      .limit(1000),
    admin
      .from("cf_problems")
      .select("contest_id, index, name, rating, tags")
      .gte("rating", stretchRange.min)
      .lte("rating", stretchRange.max)
      .order("contest_id", { ascending: true })
      .order("index", { ascending: true })
      .limit(1000),
  ]);

  const byKey = new Map<string, TrioCfProblem>();
  for (const row of [...(warmupRes.data ?? []), ...(stretchRes.data ?? [])]) {
    const key = cfProblemKey(row.contest_id, row.index);
    if (!byKey.has(key)) {
      byKey.set(key, {
        contestId: row.contest_id,
        index: row.index,
        name: row.name,
        rating: row.rating,
        tags: row.tags,
      });
    }
  }

  // Fallback if either exact band had no problems (e.g. high rating or sparse cache).
  if ((warmupRes.data?.length ?? 0) === 0 || (stretchRes.data?.length ?? 0) === 0) {
    const { data: fallback } = await admin
      .from("cf_problems")
      .select("contest_id, index, name, rating, tags")
      .gte("rating", 800)
      .order("contest_id", { ascending: true })
      .order("index", { ascending: true })
      .limit(1000);

    for (const row of fallback ?? []) {
      const key = cfProblemKey(row.contest_id, row.index);
      if (!byKey.has(key)) {
        byKey.set(key, {
          contestId: row.contest_id,
          index: row.index,
          name: row.name,
          rating: row.rating,
          tags: row.tags,
        });
      }
    }
  }

  return [...byKey.values()];
}

export async function fetchUserTrioContext(userId: string, ratingBase: number, yesterday: string) {
  const admin = createSupabaseAdminClient();

  const [cfProblems, csesProblemsRes, csesProgressRes, upsolveRes, yesterdayRes] =
    await Promise.all([
      fetchCfProblemsForTrio(ratingBase),
      admin
        .from("cses_problems")
        .select("task_id, title, category, sort_order")
        .order("sort_order", { ascending: true }),
      admin.from("cses_progress").select("task_id").eq("user_id", userId),
      admin
        .from("upsolve_items")
        .select("contest_id, problem_index, status")
        .eq("user_id", userId)
        .in("status", ["pending", "snoozed", "solved"]),
      admin
        .from("daily_trio")
        .select("day, slot, problem_ref, swapped, completed_at")
        .eq("user_id", userId)
        .eq("day", yesterday),
    ]);

  // Paginate solved CF submissions so users with > 1000 OK submissions never get truncated.
  const solvedProblemKeys = new Set<string>();
  const PAGE = 1000;
  for (let offset = 0; offset < 20_000; offset += PAGE) {
    const { data: okSubs } = await admin
      .from("cf_submissions")
      .select("contest_id, problem_index")
      .eq("user_id", userId)
      .eq("verdict", "OK")
      .not("contest_id", "is", null)
      .range(offset, offset + PAGE - 1);

    if (!okSubs || okSubs.length === 0) break;
    for (const sub of okSubs) {
      solvedProblemKeys.add(cfProblemKey(sub.contest_id, sub.problem_index));
    }
    if (okSubs.length < PAGE) break;
  }

  const queuedProblemKeys = new Set<string>();
  for (const item of upsolveRes.data ?? []) {
    const key = cfProblemKey(item.contest_id, item.problem_index);
    if (item.status === "solved") {
      solvedProblemKeys.add(key);
    } else if (item.status === "pending" || item.status === "snoozed") {
      queuedProblemKeys.add(key);
    }
  }

  const csesProblems: TrioCsesProblem[] = (csesProblemsRes.data ?? []).map((p) => ({
    taskId: p.task_id,
    title: p.title,
    category: p.category,
    sortOrder: p.sort_order,
  }));

  const completedCsesTaskIds = new Set<number>((csesProgressRes.data ?? []).map((r) => r.task_id));
  const yesterdaySlots = parseTrioRows(yesterdayRes.data ?? []);
  const yesterdayTags = extractTagsFromTrioRefs(yesterdaySlots.map((s) => s.problemRef));

  return {
    cfProblems,
    csesProblems,
    solvedProblemKeys,
    queuedProblemKeys,
    completedCsesTaskIds,
    yesterdayTags,
  };
}

/**
 * Checks incomplete CF Daily Trio slots against cf_submissions (verdict = 'OK')
 * and marks them completed automatically. Called during Codeforces sync.
 */
export async function reconcileUserDailyTrio(userId: string): Promise<number> {
  const admin = createSupabaseAdminClient();
  const { data: openRows } = await admin
    .from("daily_trio")
    .select("day, slot, problem_ref, swapped, completed_at")
    .eq("user_id", userId)
    .in("slot", ["warmup", "stretch"])
    .is("completed_at", null)
    .order("day", { ascending: false })
    .limit(14);

  const parsed = parseTrioRows(openRows ?? []);
  if (parsed.length === 0) return 0;

  const contestIds = new Set<number>();
  for (const row of parsed) {
    if (row.problemRef.kind === "codeforces") {
      contestIds.add(row.problemRef.contestId);
    }
  }
  if (contestIds.size === 0) return 0;

  const { data: okSubs } = await admin
    .from("cf_submissions")
    .select("contest_id, problem_index, verdict, submitted_at")
    .eq("user_id", userId)
    .eq("verdict", "OK")
    .in("contest_id", [...contestIds]);

  const completions = findTrioAutoCompletions(
    parsed.map((r) => ({
      day: r.day,
      slot: r.slot,
      problemRef: r.problemRef,
      swapped: r.swapped,
      completedAt: r.completedAt,
    })),
    (okSubs ?? []).map((s) => ({
      contestId: s.contest_id,
      problemIndex: s.problem_index,
      verdict: s.verdict,
      submittedAt: s.submitted_at,
    })),
  );

  for (const c of completions) {
    await admin
      .from("daily_trio")
      .update({ completed_at: c.completedAt })
      .eq("user_id", userId)
      .eq("day", c.day)
      .eq("slot", c.slot)
      .is("completed_at", null);
  }

  return completions.length;
}

/**
 * Reads today's Daily Trio for the signed-in user, deterministically generating and
 * persisting any missing slots so reloads always show the same trio.
 */
export async function getOrCreateTodayTrio(
  userId: string,
  timezone: string,
  now: Date = new Date(),
): Promise<DailyTrioBundle> {
  const admin = createSupabaseAdminClient();
  const day = getLocalDayString(now, timezone);
  const yesterday = getPreviousDayString(day);

  const [{ data: profile }, { data: existingRows }] = await Promise.all([
    admin
      .from("profiles")
      .select("cf_rating, default_rating, show_trio_tags")
      .eq("id", userId)
      .maybeSingle(),
    admin
      .from("daily_trio")
      .select("day, slot, problem_ref, swapped, completed_at")
      .eq("user_id", userId)
      .eq("day", day),
  ]);

  const cfRating = profile?.cf_rating ?? null;
  const defaultRating = profile?.default_rating ?? 1200;
  const showTrioTags = profile?.show_trio_tags ?? false;
  const ratingBase = resolveTrioRatingBase(cfRating, defaultRating);

  let slots = parseTrioRows(existingRows ?? []);
  const existingSlotSet = new Set(slots.map((s) => s.slot));

  if (existingSlotSet.size < 3) {
    const ctx = await fetchUserTrioContext(userId, ratingBase, yesterday);
    const built = buildDailyTrio({
      userId,
      day,
      cfRating,
      defaultRating,
      cfProblems: ctx.cfProblems,
      csesProblems: ctx.csesProblems,
      solvedProblemKeys: ctx.solvedProblemKeys,
      queuedProblemKeys: ctx.queuedProblemKeys,
      completedCsesTaskIds: ctx.completedCsesTaskIds,
      yesterdayTags: ctx.yesterdayTags,
    });

    const toInsert: Array<{
      user_id: string;
      day: string;
      slot: TrioSlot;
      problem_ref: NonNullable<Json>;
      swapped: boolean;
      completed_at: string | null;
    }> = [];

    if (!existingSlotSet.has("warmup") && built.warmup) {
      toInsert.push({
        user_id: userId,
        day,
        slot: "warmup",
        problem_ref: built.warmup as unknown as NonNullable<Json>,
        swapped: false,
        completed_at: null,
      });
    }
    if (!existingSlotSet.has("stretch") && built.stretch) {
      toInsert.push({
        user_id: userId,
        day,
        slot: "stretch",
        problem_ref: built.stretch as unknown as NonNullable<Json>,
        swapped: false,
        completed_at: null,
      });
    }
    if (!existingSlotSet.has("cses") && built.cses) {
      toInsert.push({
        user_id: userId,
        day,
        slot: "cses",
        problem_ref: built.cses as unknown as NonNullable<Json>,
        swapped: false,
        completed_at: null,
      });
    }

    if (toInsert.length > 0) {
      await admin
        .from("daily_trio")
        .upsert(toInsert, { onConflict: "user_id,day,slot", ignoreDuplicates: true });

      const { data: refreshed } = await admin
        .from("daily_trio")
        .select("day, slot, problem_ref, swapped, completed_at")
        .eq("user_id", userId)
        .eq("day", day);
      slots = parseTrioRows(refreshed ?? []);
    }
  }

  // Reconcile any CF auto-completions that happened before page load.
  const autoCount = await reconcileUserDailyTrio(userId);
  if (autoCount > 0) {
    const { data: refreshed } = await admin
      .from("daily_trio")
      .select("day, slot, problem_ref, swapped, completed_at")
      .eq("user_id", userId)
      .eq("day", day);
    slots = parseTrioRows(refreshed ?? []);
  }

  return { day, ratingBase, showTrioTags, slots };
}

export async function rotateIcsToken(userId: string): Promise<string> {
  const admin = createSupabaseAdminClient();
  const token = crypto.randomBytes(32).toString("base64url");
  const { error } = await admin.from("ics_tokens").upsert(
    {
      user_id: userId,
      token,
      rotated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) {
    throw new Error(`Failed to rotate calendar token: ${error.message}`);
  }
  return token;
}

export interface PalettePayload {
  nextContestId: number | null;
  nextContestName: string | null;
  showTrioTags: boolean;
  contests: Array<{
    id: number;
    name: string;
    startTime: string;
  }>;
  upsolveItems: Array<{
    id: string;
    contestId: number;
    contestName: string;
    problemIndex: string;
    problemName: string;
    rating: number | null;
    tags: string[];
  }>;
  trioItems: Array<{
    slot: TrioSlot;
    title: string;
    subtitle: string;
    url: string;
    tags: string[];
    completed: boolean;
  }>;
  hackathonCards: Array<{
    id: string;
    title: string;
    status: string;
    mode: string;
  }>;
}

export async function getPalettePayload(
  supabase: SupabaseClient<Database>,
  userId: string,
  timezone: string,
  now: Date = new Date(),
): Promise<PalettePayload> {
  const day = getLocalDayString(now, timezone);

  const [{ data: profile }, contests, upsolveItems, { data: trioRows }, { data: cardRows }] =
    await Promise.all([
      supabase.from("profiles").select("show_trio_tags").eq("id", userId).maybeSingle(),
      getUpcomingContests(supabase),
      getUpsolveItemsView(supabase, userId, now),
      supabase
        .from("daily_trio")
        .select("day, slot, problem_ref, swapped, completed_at")
        .eq("user_id", userId)
        .eq("day", day),
      supabase
        .from("hackathon_cards")
        .select("id, title, status, mode")
        .eq("user_id", userId)
        .neq("status", "archived")
        .order("updated_at", { ascending: false })
        .limit(50),
    ]);

  const showTrioTags = profile?.show_trio_tags ?? false;
  const parsedTrio = parseTrioRows(trioRows ?? []);

  const trioItems = parsedTrio.map((row) => {
    if (row.problemRef.kind === "codeforces") {
      return {
        slot: row.slot,
        title: `${row.problemRef.index}. ${row.problemRef.name}`,
        subtitle: `Daily Trio · ${row.slot === "warmup" ? "Warm-up" : "Stretch"} · ${String(row.problemRef.rating)}`,
        url: `https://codeforces.com/contest/${String(row.problemRef.contestId)}/problem/${encodeURIComponent(row.problemRef.index)}`,
        tags: showTrioTags ? row.problemRef.tags : [],
        completed: row.completedAt !== null,
      };
    }
    return {
      slot: row.slot,
      title: row.problemRef.title,
      subtitle: showTrioTags
        ? `Daily Trio · CSES · ${row.problemRef.category}`
        : "Daily Trio · CSES",
      url: `https://cses.fi/problemset/task/${String(row.problemRef.taskId)}`,
      tags: showTrioTags ? [row.problemRef.category] : [],
      completed: row.completedAt !== null,
    };
  });

  const nextContest = contests[0] ?? null;

  return {
    nextContestId: nextContest?.id ?? null,
    nextContestName: nextContest?.name ?? null,
    showTrioTags,
    contests: contests.slice(0, 20).map((c) => ({
      id: c.id,
      name: c.name,
      startTime: c.startTime,
    })),
    upsolveItems: upsolveItems.slice(0, 100).map((u) => ({
      id: u.id,
      contestId: u.contestId,
      contestName: u.contestName,
      problemIndex: u.problemIndex,
      problemName: u.problemName,
      rating: u.rating,
      tags: u.tags,
    })),
    trioItems,
    hackathonCards: (cardRows ?? []).map((c) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      mode: c.mode,
    })),
  };
}

export function toTrioSlotState(view: DailyTrioSlotView): TrioSlotState {
  return {
    slot: view.slot,
    problemRef: view.problemRef,
    swapped: view.swapped,
    completedAt: view.completedAt,
  };
}
