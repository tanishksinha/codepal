import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { REMINDER_CONFIG, type ChannelType } from "@/config/reminders";
import { getClientEnv } from "@/env/client";
import type { Database, Json } from "@/lib/db/types";
import {
  planContestReminders,
  planDeadlineReminders,
  type ReminderChannelInfo,
  type ReminderContestInfo,
  type ReminderDeadlineInfo,
  type ReminderPrefsInfo,
} from "@/lib/reminders";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Explicit non-secret column list for user-facing notification_channels queries.
 * NEVER includes `config` (which is also blocked at Postgres grant level).
 */
export const PUBLIC_CHANNEL_COLUMNS =
  "id, user_id, type, hint, verified_at, enabled, failure_count, disabled_reason, last_success_at, created_at, updated_at" as const;

export interface PublicNotificationChannel {
  id: string;
  type: ChannelType;
  hint: string;
  verifiedAt: string | null;
  enabled: boolean;
  failureCount: number;
  disabledReason: string | null;
  lastSuccessAt: string | null;
  createdAt: string;
}

export interface NotificationPrefsView {
  contestRemindersEnabled: boolean;
  contestMinutesBefore: number[];
  deadlineRemindersEnabled: boolean;
  deadlineHoursBefore: number[];
  dailyNudgeTime: string | null;
  streakNudgeTime: string | null;
  quietStart: string | null;
  quietEnd: string | null;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefsView = {
  contestRemindersEnabled: true,
  contestMinutesBefore: [...REMINDER_CONFIG.defaultContestOffsetsMinutes],
  deadlineRemindersEnabled: true,
  deadlineHoursBefore: [...REMINDER_CONFIG.defaultDeadlineOffsetsHours],
  dailyNudgeTime: null,
  streakNudgeTime: null,
  quietStart: null,
  quietEnd: null,
};

function normalizeTimeShort(raw: string | null): string | null {
  if (!raw) return null;
  return raw.slice(0, 5); // "HH:MM:SS" -> "HH:MM"
}

export async function getUserNotificationChannels(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<PublicNotificationChannel[]> {
  const { data, error } = await supabase
    .from("notification_channels")
    .select(PUBLIC_CHANNEL_COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: true });

  if (error) return [];

  return data.map((row) => ({
    id: row.id,
    type: row.type as ChannelType,
    hint: row.hint,
    verifiedAt: row.verified_at,
    enabled: row.enabled,
    failureCount: row.failure_count,
    disabledReason: row.disabled_reason,
    lastSuccessAt: row.last_success_at,
    createdAt: row.created_at,
  }));
}

export async function getOrDefaultNotificationPrefs(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<NotificationPrefsView> {
  const { data, error } = await supabase
    .from("notification_prefs")
    .select(
      "contest_reminders_enabled, contest_minutes_before, deadline_reminders_enabled, deadline_hours_before, daily_nudge_time, streak_nudge_time, quiet_start, quiet_end",
    )
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) {
    return {
      ...DEFAULT_NOTIFICATION_PREFS,
      contestMinutesBefore: [...DEFAULT_NOTIFICATION_PREFS.contestMinutesBefore],
      deadlineHoursBefore: [...DEFAULT_NOTIFICATION_PREFS.deadlineHoursBefore],
    };
  }

  return {
    contestRemindersEnabled: data.contest_reminders_enabled,
    contestMinutesBefore: [...data.contest_minutes_before],
    deadlineRemindersEnabled: data.deadline_reminders_enabled,
    deadlineHoursBefore: [...data.deadline_hours_before],
    dailyNudgeTime: normalizeTimeShort(data.daily_nudge_time),
    streakNudgeTime: normalizeTimeShort(data.streak_nudge_time),
    quietStart: normalizeTimeShort(data.quiet_start),
    quietEnd: normalizeTimeShort(data.quiet_end),
  };
}

export async function getUserContestReminderOverrides(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<Record<number, boolean>> {
  const { data, error } = await supabase
    .from("contest_reminders")
    .select("contest_id, enabled")
    .eq("user_id", userId);

  if (error) return {};

  const map: Record<number, boolean> = {};
  for (const row of data) {
    map[row.contest_id] = row.enabled;
  }
  return map;
}

/**
 * Reconciles pending contest outbox rows for a single user immediately after a preference,
 * channel, or per-contest "Remind me" toggle change.
 */
export async function reconcileUserContestOutbox(
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  const admin = createSupabaseAdminClient();

  const [profileRes, prefsRes, channelsRes, contestsRes, overridesRes] = await Promise.all([
    admin.from("profiles").select("timezone").eq("id", userId).maybeSingle(),
    admin
      .from("notification_prefs")
      .select(
        "contest_reminders_enabled, contest_minutes_before, daily_nudge_time, quiet_start, quiet_end",
      )
      .eq("user_id", userId)
      .maybeSingle(),
    admin
      .from("notification_channels")
      .select("id, type, enabled, verified_at")
      .eq("user_id", userId),
    admin
      .from("cf_contests")
      .select("id, name, phase, start_time")
      .eq("phase", "BEFORE")
      .not("start_time", "is", null)
      .order("start_time", { ascending: true })
      .limit(50),
    admin.from("contest_reminders").select("contest_id, enabled").eq("user_id", userId),
  ]);

  const timezone = profileRes.data?.timezone ?? "Asia/Kolkata";
  const prefs: ReminderPrefsInfo = prefsRes.data
    ? {
        contestRemindersEnabled: prefsRes.data.contest_reminders_enabled,
        contestMinutesBefore: prefsRes.data.contest_minutes_before,
        dailyNudgeTime: prefsRes.data.daily_nudge_time,
        quietStart: prefsRes.data.quiet_start,
        quietEnd: prefsRes.data.quiet_end,
      }
    : DEFAULT_NOTIFICATION_PREFS;

  const channels: ReminderChannelInfo[] = (channelsRes.data ?? []).map((c) => ({
    id: c.id,
    type: c.type as ChannelType,
    enabled: c.enabled,
    verifiedAt: c.verified_at,
  }));

  const contests: ReminderContestInfo[] = (contestsRes.data ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    phase: c.phase,
    startTime: c.start_time,
  }));

  const overrideMap = new Map<number, boolean>(
    (overridesRes.data ?? []).map((o) => [o.contest_id, o.enabled]),
  );

  const planned = planContestReminders({
    userId,
    contests,
    prefs,
    channels,
    contestOverrides: overrideMap,
    now,
    timezone,
  });

  // Remove any pending contest reminders that are no longer desired (e.g. muted contest,
  // removed offset, disabled channel, or quiet-hours change).
  const { data: existingPending } = await admin
    .from("notification_outbox")
    .select("id, dedupe_key")
    .eq("user_id", userId)
    .eq("kind", "contest")
    .eq("status", "pending");

  const plannedKeys = new Set(planned.map((p) => p.dedupeKey));
  const staleIds = (existingPending ?? [])
    .filter((row) => !plannedKeys.has(row.dedupe_key))
    .map((row) => row.id);

  if (staleIds.length > 0) {
    await admin.from("notification_outbox").delete().in("id", staleIds).eq("user_id", userId);
  }

  if (planned.length === 0) return 0;

  const rpcPayload = planned.map((row) => ({
    user_id: row.userId,
    channel_id: row.channelId,
    dedupe_key: row.dedupeKey,
    kind: row.kind,
    payload: row.payload as unknown as Json,
    send_at: row.sendAt.toISOString(),
  }));

  const { data: affected } = await admin.rpc("upsert_pending_outbox_rows", {
    p_rows: rpcPayload as unknown as Json,
  });

  return typeof affected === "number" ? affected : planned.length;
}

/**
 * Reconciles pending hackathon deadline outbox rows for a single user immediately
 * after any deadline create/update/toggle/delete, card archive/restore/delete,
 * channel change, or preference update. Guarantees zero duplicates.
 */
export async function reconcileUserDeadlineOutbox(
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  const admin = createSupabaseAdminClient();
  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL;

  const [profileRes, prefsRes, channelsRes, cardsRes] = await Promise.all([
    admin.from("profiles").select("timezone").eq("id", userId).maybeSingle(),
    admin
      .from("notification_prefs")
      .select(
        "contest_reminders_enabled, contest_minutes_before, deadline_reminders_enabled, deadline_hours_before, daily_nudge_time, quiet_start, quiet_end",
      )
      .eq("user_id", userId)
      .maybeSingle(),
    admin
      .from("notification_channels")
      .select("id, type, enabled, verified_at")
      .eq("user_id", userId),
    admin
      .from("hackathon_cards")
      .select("id, title, url")
      .eq("user_id", userId)
      .neq("status", "archived"),
  ]);

  const activeCards = cardsRes.data ?? [];
  const cardById = new Map(activeCards.map((c) => [c.id, { title: c.title, url: c.url }]));

  const deadlinesRes =
    activeCards.length > 0
      ? await admin
          .from("card_deadlines")
          .select("id, card_id, label, due_at, done")
          .in("card_id", [...cardById.keys()])
          .eq("done", false)
      : { data: [] };

  const deadlines: ReminderDeadlineInfo[] = (deadlinesRes.data ?? []).flatMap((d) => {
    const parent = cardById.get(d.card_id);
    if (!parent) return [];
    return [
      {
        id: d.id,
        cardId: d.card_id,
        cardTitle: parent.title,
        cardUrl: parent.url,
        label: d.label,
        dueAt: d.due_at,
        done: d.done,
      },
    ];
  });

  const timezone = profileRes.data?.timezone ?? "Asia/Kolkata";
  const prefs: ReminderPrefsInfo = prefsRes.data
    ? {
        contestRemindersEnabled: prefsRes.data.contest_reminders_enabled,
        contestMinutesBefore: prefsRes.data.contest_minutes_before,
        deadlineRemindersEnabled: prefsRes.data.deadline_reminders_enabled,
        deadlineHoursBefore: prefsRes.data.deadline_hours_before,
        dailyNudgeTime: prefsRes.data.daily_nudge_time,
        quietStart: prefsRes.data.quiet_start,
        quietEnd: prefsRes.data.quiet_end,
      }
    : DEFAULT_NOTIFICATION_PREFS;

  const channels: ReminderChannelInfo[] = (channelsRes.data ?? []).map((c) => ({
    id: c.id,
    type: c.type as ChannelType,
    enabled: c.enabled,
    verifiedAt: c.verified_at,
  }));

  const planned = planDeadlineReminders({
    userId,
    deadlines,
    prefs,
    channels,
    now,
    timezone,
    siteUrl,
  });

  const { data: existingPending } = await admin
    .from("notification_outbox")
    .select("id, dedupe_key")
    .eq("user_id", userId)
    .eq("kind", "deadline")
    .eq("status", "pending");

  const plannedKeys = new Set(planned.map((p) => p.dedupeKey));
  const staleIds = (existingPending ?? [])
    .filter((row) => !plannedKeys.has(row.dedupe_key))
    .map((row) => row.id);

  if (staleIds.length > 0) {
    await admin.from("notification_outbox").delete().in("id", staleIds).eq("user_id", userId);
  }

  if (planned.length === 0) return 0;

  const rpcPayload = planned.map((row) => ({
    user_id: row.userId,
    channel_id: row.channelId,
    dedupe_key: row.dedupeKey,
    kind: row.kind,
    payload: row.payload as unknown as Json,
    send_at: row.sendAt.toISOString(),
  }));

  const { data: affected } = await admin.rpc("upsert_pending_outbox_rows", {
    p_rows: rpcPayload as unknown as Json,
  });

  return typeof affected === "number" ? affected : planned.length;
}
