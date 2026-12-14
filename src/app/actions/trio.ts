"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  fetchUserTrioContext,
  rotateIcsToken,
  TrioProblemRefSchema,
  type DailyTrioSlotView,
} from "@/lib/db/trio";
import type { Json } from "@/lib/db/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  cfProblemKey,
  getLocalDayString,
  getPreviousDayString,
  resolveTrioRatingBase,
  swapTrioSlot,
} from "@/lib/trio";

const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SlotSchema = z.enum(["warmup", "stretch", "cses"]);

const SwapSlotSchema = z.object({
  day: DaySchema,
  slot: SlotSchema,
});

const ToggleCsesSchema = z.object({
  day: DaySchema,
  taskId: z.number().int().positive(),
  done: z.boolean(),
});

const ShowTrioTagsSchema = z.object({
  showTrioTags: z.boolean(),
});

export type SwapActionResult = { ok: true; slot: DailyTrioSlotView } | { ok: false; error: string };

export type ToggleCsesActionResult =
  { ok: true; completedAt: string | null } | { ok: false; error: string };

export type SimpleActionResult = { ok: true } | { ok: false; error: string };

export type RotateTokenActionResult = { ok: true; token: string } | { ok: false; error: string };

async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  return { supabase, user };
}

export async function swapDailyTrioSlot(raw: {
  day: string;
  slot: "warmup" | "stretch" | "cses";
}): Promise<SwapActionResult> {
  const parsed = SwapSlotSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid swap request" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const admin = createSupabaseAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("timezone, cf_rating, default_rating")
    .eq("id", auth.user.id)
    .maybeSingle();

  const timezone = profile?.timezone ?? "Asia/Kolkata";
  const today = getLocalDayString(new Date(), timezone);
  if (parsed.data.day !== today) {
    return { ok: false, error: "You can only swap slots for today's trio." };
  }

  const { data: todayRows } = await admin
    .from("daily_trio")
    .select("day, slot, problem_ref, swapped, completed_at")
    .eq("user_id", auth.user.id)
    .eq("day", today);

  const currentRow = (todayRows ?? []).find((r) => r.slot === parsed.data.slot);
  if (!currentRow) return { ok: false, error: "Trio slot not found." };
  if (currentRow.swapped) {
    return { ok: false, error: "You already swapped this slot today." };
  }
  if (currentRow.completed_at !== null) {
    return { ok: false, error: "Completed slots cannot be swapped." };
  }

  const currentRef = TrioProblemRefSchema.safeParse(currentRow.problem_ref);
  if (!currentRef.success) return { ok: false, error: "Invalid trio problem data." };

  const otherSlotProblemKeys = new Set<string>();
  for (const row of todayRows ?? []) {
    if (row.slot === parsed.data.slot) continue;
    const ref = TrioProblemRefSchema.safeParse(row.problem_ref);
    if (ref.success && ref.data.kind === "codeforces") {
      otherSlotProblemKeys.add(cfProblemKey(ref.data.contestId, ref.data.index));
    }
  }

  const cfRating = profile?.cf_rating ?? null;
  const defaultRating = profile?.default_rating ?? 1200;
  const ratingBase = resolveTrioRatingBase(cfRating, defaultRating);
  const yesterday = getPreviousDayString(today);
  const ctx = await fetchUserTrioContext(auth.user.id, ratingBase, yesterday);

  const result = swapTrioSlot({
    userId: auth.user.id,
    day: today,
    current: {
      slot: parsed.data.slot,
      problemRef: currentRef.data,
      swapped: currentRow.swapped,
      completedAt: currentRow.completed_at,
    },
    cfRating,
    defaultRating,
    cfProblems: ctx.cfProblems,
    csesProblems: ctx.csesProblems,
    solvedProblemKeys: ctx.solvedProblemKeys,
    queuedProblemKeys: ctx.queuedProblemKeys,
    completedCsesTaskIds: ctx.completedCsesTaskIds,
    yesterdayTags: ctx.yesterdayTags,
    otherSlotProblemKeys,
  });

  if (!result.ok) {
    const message =
      result.reason === "already_swapped"
        ? "You already swapped this slot today."
        : result.reason === "already_completed"
          ? "Completed slots cannot be swapped."
          : "No alternative problem available for this slot.";
    return { ok: false, error: message };
  }

  // Atomic conditional update guarantees swap-once even under concurrent requests.
  const { data: updated, error } = await admin
    .from("daily_trio")
    .update({
      problem_ref: result.problemRef as unknown as NonNullable<Json>,
      swapped: true,
    })
    .eq("user_id", auth.user.id)
    .eq("day", today)
    .eq("slot", parsed.data.slot)
    .eq("swapped", false)
    .is("completed_at", null)
    .select("day, slot, problem_ref, swapped, completed_at")
    .maybeSingle();

  if (error || !updated) {
    return { ok: false, error: "This slot has already been swapped or completed." };
  }

  revalidatePath("/today");
  return {
    ok: true,
    slot: {
      day: updated.day,
      slot: parsed.data.slot,
      problemRef: result.problemRef,
      swapped: updated.swapped,
      completedAt: updated.completed_at,
    },
  };
}

export async function toggleCsesTrioDone(raw: {
  day: string;
  taskId: number;
  done: boolean;
}): Promise<ToggleCsesActionResult> {
  const parsed = ToggleCsesSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid CSES completion input" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const admin = createSupabaseAdminClient();
  const { data: row } = await admin
    .from("daily_trio")
    .select("problem_ref")
    .eq("user_id", auth.user.id)
    .eq("day", parsed.data.day)
    .eq("slot", "cses")
    .maybeSingle();

  if (!row) return { ok: false, error: "CSES trio slot not found." };
  const ref = TrioProblemRefSchema.safeParse(row.problem_ref);
  if (!ref.success || ref.data.kind !== "cses" || ref.data.taskId !== parsed.data.taskId) {
    return { ok: false, error: "Task does not match today's CSES slot." };
  }

  const completedAt = parsed.data.done ? new Date().toISOString() : null;

  if (parsed.data.done) {
    const { error: progErr } = await auth.supabase.from("cses_progress").upsert(
      {
        user_id: auth.user.id,
        task_id: parsed.data.taskId,
        done_at: completedAt ?? new Date().toISOString(),
      },
      { onConflict: "user_id,task_id", ignoreDuplicates: true },
    );
    if (progErr) return { ok: false, error: "Failed to record CSES progress." };
  } else {
    const { error: delErr } = await auth.supabase
      .from("cses_progress")
      .delete()
      .eq("user_id", auth.user.id)
      .eq("task_id", parsed.data.taskId);
    if (delErr) return { ok: false, error: "Failed to undo CSES progress." };
  }

  const { error: trioErr } = await admin
    .from("daily_trio")
    .update({ completed_at: completedAt })
    .eq("user_id", auth.user.id)
    .eq("day", parsed.data.day)
    .eq("slot", "cses");

  if (trioErr) return { ok: false, error: "Failed to update Daily Trio status." };

  revalidatePath("/today");
  return { ok: true, completedAt };
}

export async function setShowTrioTags(raw: { showTrioTags: boolean }): Promise<SimpleActionResult> {
  const parsed = ShowTrioTagsSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid setting value" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const { error } = await auth.supabase
    .from("profiles")
    .update({ show_trio_tags: parsed.data.showTrioTags })
    .eq("id", auth.user.id);

  if (error) return { ok: false, error: "Failed to update tag visibility preference." };

  revalidatePath("/today");
  revalidatePath("/settings");
  return { ok: true };
}

export async function rotatePersonalIcsToken(): Promise<RotateTokenActionResult> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  try {
    const token = await rotateIcsToken(auth.user.id);
    revalidatePath("/contests");
    revalidatePath("/settings");
    return { ok: true, token };
  } catch {
    return { ok: false, error: "Failed to rotate calendar feed token." };
  }
}
