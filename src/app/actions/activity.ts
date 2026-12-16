"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  ACTIVITY_CONFIG,
  MANUAL_ACTIVITY_KINDS,
  type ManualActivityKind,
  type ProtectionKind,
} from "@/config/activity";
import {
  addDays,
  canApplyFreeze,
  effectiveProtectionEndDay,
  isValidDayString,
  localDay,
  summarizeActivityByDay,
} from "@/lib/activity";
import { rebuildCodeforcesActivity } from "@/lib/db/activity";
import type { Database, Json } from "@/lib/db/types";
import { FakeClock } from "@/lib/net/clock";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { syncGithubActivityForUser } from "@/lib/sync/github";

const ManualKindValues = MANUAL_ACTIVITY_KINDS.map((k) => k.value) as [
  ManualActivityKind,
  ...ManualActivityKind[],
];

const DayStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format")
  .refine(isValidDayString, { message: "Invalid calendar date" });

const LogManualSchema = z.object({
  kind: z.enum(ManualKindValues),
  points: z
    .number()
    .int()
    .min(ACTIVITY_CONFIG.manualMinPoints)
    .max(ACTIVITY_CONFIG.manualMaxPoints),
  day: DayStringSchema.optional(),
  note: z.string().trim().max(160).optional(),
});

const DeleteManualSchema = z.object({
  id: z.uuid(),
});

const ApplyFreezeSchema = z.object({
  day: DayStringSchema,
});

const AddProtectionSchema = z
  .object({
    kind: z.enum(["exam", "vacation"]),
    startDay: DayStringSchema,
    endDay: DayStringSchema,
    note: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.endDay >= v.startDay, {
    message: "End date must be on or after start date.",
  });

const DeleteProtectionSchema = z.object({
  id: z.uuid(),
});

const GithubUsernameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/, "Invalid GitHub username")
  .nullable();

const TimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    },
    { message: "Invalid IANA timezone" },
  );

const ProfileActivitySettingsSchema = z.object({
  githubUsername: GithubUsernameSchema.optional(),
  timezone: TimezoneSchema.optional(),
  cockpitDensity: z.boolean().optional(),
});

async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  return { supabase, user };
}

function revalidateActivityViews() {
  revalidatePath("/activity");
  revalidatePath("/today");
  revalidatePath("/settings");
}

export async function logManualActivity(input: {
  kind: ManualActivityKind;
  points: number;
  day?: string;
  note?: string;
}): Promise<{ ok: true; id: string; day: string } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = LogManualSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid activity entry." };
  }

  const { data: profile } = await auth.supabase
    .from("profiles")
    .select("timezone")
    .eq("id", auth.user.id)
    .maybeSingle();

  const timezone = profile?.timezone ?? "Asia/Kolkata";
  const today = localDay(Date.now(), timezone);
  const targetDay = parsed.data.day ?? today;

  if (targetDay > today) {
    return { ok: false, error: "Cannot log activity for a future date." };
  }

  const ref = `manual:${crypto.randomUUID()}`;
  const meta: NonNullable<Json> = parsed.data.note ? { note: parsed.data.note } : {};

  const { data, error } = await auth.supabase
    .from("activity_events")
    .insert({
      user_id: auth.user.id,
      source: "manual",
      day: targetDay,
      points: parsed.data.points,
      kind: parsed.data.kind,
      ref,
      meta,
    })
    .select("id")
    .single();

  if (error) {
    return { ok: false, error: "Could not save activity entry." };
  }

  revalidateActivityViews();
  return { ok: true, id: data.id, day: targetDay };
}

export async function deleteManualActivity(input: {
  id: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = DeleteManualSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid entry id." };

  const { error } = await auth.supabase
    .from("activity_events")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id)
    .eq("source", "manual");

  if (error) {
    return { ok: false, error: "Could not remove manual entry." };
  }

  revalidateActivityViews();
  return { ok: true };
}

const FREEZE_REASON_MESSAGE: Record<string, string> = {
  invalid_day: "Invalid date.",
  future_or_today: "Freezes can only be applied to a past missed day.",
  already_active: "That day already has activity points.",
  already_frozen: "A freeze is already applied to that day.",
  already_protected: "That day is already covered by exam or vacation mode.",
  window_expired: "The 24-hour window to freeze that day has passed.",
  month_cap_reached: "All 2 streak freezes for that month have already been used.",
};

export async function applyManualFreeze(input: {
  day: string;
}): Promise<{ ok: true; day: string } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = ApplyFreezeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid freeze date." };
  }

  const admin = createSupabaseAdminClient();
  const [profileRes, eventsRes, protRes] = await Promise.all([
    admin.from("profiles").select("timezone").eq("id", auth.user.id).maybeSingle(),
    admin
      .from("activity_events")
      .select("source, day, points")
      .eq("user_id", auth.user.id)
      .eq("day", parsed.data.day),
    admin.from("streak_protections").select("kind, start_day, end_day").eq("user_id", auth.user.id),
  ]);

  const timezone = profileRes.data?.timezone ?? "Asia/Kolkata";
  const summary = summarizeActivityByDay(
    (eventsRes.data ?? []).map((r) => ({
      source: r.source as "codeforces" | "github" | "manual",
      day: r.day,
      points: r.points,
    })),
  );
  const protections = (protRes.data ?? []).map((p) => ({
    kind: p.kind as ProtectionKind,
    startDay: p.start_day,
    endDay: p.end_day,
  }));

  const check = canApplyFreeze({
    day: parsed.data.day,
    totalsByDay: summary.totalsByDay,
    protections,
    clock: new FakeClock(Date.now()),
    timezone,
  });

  if (!check.ok) {
    return { ok: false, error: FREEZE_REASON_MESSAGE[check.reason] ?? "Freeze not eligible." };
  }

  const { error } = await admin.rpc("apply_streak_freeze", {
    p_user_id: auth.user.id,
    p_day: parsed.data.day,
    p_month_cap: ACTIVITY_CONFIG.freezesPerMonth,
  });

  if (error) {
    if (error.message.includes("freeze_already_applied")) {
      return { ok: false, error: FREEZE_REASON_MESSAGE.already_frozen ?? "Already frozen." };
    }
    if (error.message.includes("freeze_month_cap")) {
      return {
        ok: false,
        error: FREEZE_REASON_MESSAGE.month_cap_reached ?? "Monthly cap reached.",
      };
    }
    return { ok: false, error: "Could not apply streak freeze." };
  }

  revalidateActivityViews();
  return { ok: true, day: parsed.data.day };
}

export async function addProtectionRange(input: {
  kind: "exam" | "vacation";
  startDay: string;
  endDay: string;
  note?: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = AddProtectionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid protection range." };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("streak_protections")
    .insert({
      user_id: auth.user.id,
      kind: parsed.data.kind,
      start_day: parsed.data.startDay,
      end_day: parsed.data.endDay,
      note: parsed.data.note ? parsed.data.note : null,
    })
    .select("id")
    .single();

  if (error) {
    return { ok: false, error: "Could not save protection range." };
  }

  revalidateActivityViews();
  return { ok: true, id: data.id };
}

export async function deleteProtectionRange(input: {
  id: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = DeleteProtectionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid protection id." };

  const admin = createSupabaseAdminClient();
  // Freezes cannot be refunded by deletion; only exam/vacation ranges can be removed.
  const { error } = await admin
    .from("streak_protections")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id)
    .in("kind", ["exam", "vacation"]);

  if (error) {
    return { ok: false, error: "Could not remove protection range." };
  }

  revalidateActivityViews();
  return { ok: true };
}

/**
 * Toggles exam mode ON/OFF (Command Palette + Activity page + Exam banner).
 * - Turning ON creates an open-ended exam range starting today (auto-ends after 60 days).
 *   Any previously expired open-ended exam row (>60 days old) is closed first.
 * - Turning OFF closes or removes any exam range covering today so the always-visible
 *   "Exam mode on" indicator clears immediately while preserving past protected days.
 */
export async function toggleExamMode(): Promise<
  { ok: true; active: boolean } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const admin = createSupabaseAdminClient();
  const [{ data: profile }, { data: examRows }] = await Promise.all([
    admin.from("profiles").select("timezone").eq("id", auth.user.id).maybeSingle(),
    admin
      .from("streak_protections")
      .select("id, kind, start_day, end_day")
      .eq("user_id", auth.user.id)
      .eq("kind", "exam"),
  ]);

  const timezone = profile?.timezone ?? "Asia/Kolkata";
  const today = localDay(Date.now(), timezone);
  const rows = examRows ?? [];

  // Close any stale open-ended exam range that already passed its 60-day auto-end cap.
  for (const row of rows) {
    if (row.end_day === null) {
      const capEnd = effectiveProtectionEndDay({
        kind: "exam",
        startDay: row.start_day,
        endDay: null,
      });
      if (today > capEnd) {
        await admin
          .from("streak_protections")
          .update({ end_day: capEnd })
          .eq("id", row.id)
          .eq("user_id", auth.user.id);
      }
    }
  }

  const activeToday = rows.filter((row) => {
    const effEnd = effectiveProtectionEndDay({
      kind: "exam",
      startDay: row.start_day,
      endDay: row.end_day,
    });
    return today >= row.start_day && today <= effEnd;
  });

  if (activeToday.length > 0) {
    // Turn OFF: delete ranges starting today, trim ranges starting before today to yesterday.
    const yesterday = addDays(today, -1);
    for (const row of activeToday) {
      if (row.start_day >= today) {
        await admin
          .from("streak_protections")
          .delete()
          .eq("id", row.id)
          .eq("user_id", auth.user.id);
      } else {
        await admin
          .from("streak_protections")
          .update({ end_day: yesterday })
          .eq("id", row.id)
          .eq("user_id", auth.user.id);
      }
    }
    revalidateActivityViews();
    return { ok: true, active: false };
  }

  // Turn ON: create open-ended exam range starting today (auto-ends after 60 days).
  const { error } = await admin.from("streak_protections").insert({
    user_id: auth.user.id,
    kind: "exam",
    start_day: today,
    end_day: null,
    note: "Exam mode",
  });

  if (error) {
    return { ok: false, error: "Could not enable exam mode." };
  }

  revalidateActivityViews();
  return { ok: true, active: true };
}

/**
 * Updates Settings profile/display preferences: GitHub username, timezone, and Cockpit density.
 */
export async function updateProfileActivitySettings(input: {
  githubUsername?: string | null;
  timezone?: string;
  cockpitDensity?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = ProfileActivitySettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid settings." };
  }

  const admin = createSupabaseAdminClient();
  const { data: current } = await admin
    .from("profiles")
    .select("github_username, timezone, cockpit_density")
    .eq("id", auth.user.id)
    .maybeSingle();

  const patch: Database["public"]["Tables"]["profiles"]["Update"] = {};
  if (parsed.data.githubUsername !== undefined) {
    patch.github_username = parsed.data.githubUsername;
  }
  if (parsed.data.timezone !== undefined) {
    patch.timezone = parsed.data.timezone;
  }
  if (parsed.data.cockpitDensity !== undefined) {
    patch.cockpit_density = parsed.data.cockpitDensity;
  }

  if (Object.keys(patch).length > 0) {
    const { error } = await admin.from("profiles").update(patch).eq("id", auth.user.id);
    if (error) {
      return { ok: false, error: "Could not save settings." };
    }
  }

  const githubChanged =
    parsed.data.githubUsername !== undefined &&
    (parsed.data.githubUsername ?? "").toLowerCase() !==
      (current?.github_username ?? "").toLowerCase();

  if (githubChanged) {
    await Promise.all([
      admin.from("activity_events").delete().eq("user_id", auth.user.id).eq("source", "github"),
      admin.from("sync_state").delete().eq("user_id", auth.user.id).eq("source", "github"),
    ]);
    if (parsed.data.githubUsername) {
      after(async () => {
        await syncGithubActivityForUser(auth.user.id, { force: true });
      });
    }
  }

  const timezoneChanged =
    parsed.data.timezone !== undefined && parsed.data.timezone !== current?.timezone;
  if (timezoneChanged) {
    await rebuildCodeforcesActivity(auth.user.id);
  }

  revalidateActivityViews();
  return { ok: true };
}
