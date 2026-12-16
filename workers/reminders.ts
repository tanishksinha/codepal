import "server-only";
import { z } from "zod";
import type { ActivitySource, ProtectionKind } from "@/config/activity";
import type { ChannelType, ReminderKind } from "@/config/reminders";
import { getClientEnv } from "@/env/client";
import {
  computeStreak,
  summarizeActivityByDay,
  type ActivityEventInput,
  type StreakProtectionInput,
} from "@/lib/activity";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/db/reminders";
import type { Json } from "@/lib/db/types";
import { FakeClock } from "@/lib/net/clock";
import { dispatchToEncryptedChannel } from "@/lib/notify";
import {
  decideDispatch,
  nextChannelState,
  planContestReminders,
  planDeadlineReminders,
  planRetryAfterFailure,
  planStreakNudge,
  planUpsolveNudge,
  type PlannedOutboxRow,
  type ReminderChannelInfo,
  type ReminderContestInfo,
  type ReminderDeadlineInfo,
  type ReminderPrefsInfo,
} from "@/lib/reminders";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ReminderPayloadSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  url: z.string().min(1),
});

export interface GenerateRemindersReport {
  usersScanned: number;
  planned: number;
  upserted: number;
}

export interface DispatchRemindersReport {
  claimed: number;
  sent: number;
  dropped: number;
  retried: number;
  failed: number;
  channelsDisabled: number;
}

export interface RemindersCronReport {
  generate: GenerateRemindersReport;
  dispatch: DispatchRemindersReport;
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Idempotent reminder generator (SPEC §8.7).
 * Scans users with at least one enabled & verified channel and upserts due contest reminders
 * and daily upsolve nudges keyed by `dedupe_key`.
 */
export async function generateReminders(now: Date = new Date()): Promise<GenerateRemindersReport> {
  const admin = createSupabaseAdminClient();
  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL;

  // Load only non-secret channel metadata for enabled, verified channels.
  const { data: channelRows, error: chErr } = await admin
    .from("notification_channels")
    .select("id, user_id, type, enabled, verified_at")
    .eq("enabled", true)
    .not("verified_at", "is", null);

  if (chErr || channelRows.length === 0) {
    return { usersScanned: 0, planned: 0, upserted: 0 };
  }

  const channelsByUser = new Map<string, ReminderChannelInfo[]>();
  for (const row of channelRows) {
    const list = channelsByUser.get(row.user_id) ?? [];
    list.push({
      id: row.id,
      type: row.type as ChannelType,
      enabled: row.enabled,
      verifiedAt: row.verified_at,
    });
    channelsByUser.set(row.user_id, list);
  }

  const userIds = [...channelsByUser.keys()];

  const [contestsRes, profilesRes, prefsRes, overridesRes, upsolveRes, cardsRes] =
    await Promise.all([
      admin
        .from("cf_contests")
        .select("id, name, phase, start_time")
        .eq("phase", "BEFORE")
        .not("start_time", "is", null)
        .order("start_time", { ascending: true })
        .limit(50),
      admin.from("profiles").select("id, timezone").in("id", userIds),
      admin
        .from("notification_prefs")
        .select(
          "user_id, contest_reminders_enabled, contest_minutes_before, deadline_reminders_enabled, deadline_hours_before, daily_nudge_time, streak_nudge_time, quiet_start, quiet_end",
        )
        .in("user_id", userIds),
      admin.from("contest_reminders").select("user_id, contest_id, enabled").in("user_id", userIds),
      admin.from("upsolve_items").select("user_id").in("user_id", userIds).eq("status", "pending"),
      admin
        .from("hackathon_cards")
        .select("id, user_id, title, url")
        .in("user_id", userIds)
        .neq("status", "archived"),
    ]);

  const activeCards = cardsRes.data ?? [];
  const cardMetaMap = new Map(
    activeCards.map((c) => [c.id, { userId: c.user_id, title: c.title, url: c.url }]),
  );
  const deadlinesRes =
    activeCards.length > 0
      ? await admin
          .from("card_deadlines")
          .select("id, card_id, label, due_at, done")
          .in("card_id", [...cardMetaMap.keys()])
          .eq("done", false)
      : { data: [] };

  const deadlinesByUser = new Map<string, ReminderDeadlineInfo[]>();
  for (const dl of deadlinesRes.data ?? []) {
    const card = cardMetaMap.get(dl.card_id);
    if (!card) continue;
    const list = deadlinesByUser.get(card.userId) ?? [];
    list.push({
      id: dl.id,
      cardId: dl.card_id,
      cardTitle: card.title,
      cardUrl: card.url,
      label: dl.label,
      dueAt: dl.due_at,
      done: dl.done,
    });
    deadlinesByUser.set(card.userId, list);
  }

  const contests: ReminderContestInfo[] = (contestsRes.data ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    phase: c.phase,
    startTime: c.start_time,
  }));

  const tzByUser = new Map<string, string>((profilesRes.data ?? []).map((p) => [p.id, p.timezone]));

  const prefsByUser = new Map<string, ReminderPrefsInfo>();
  for (const p of prefsRes.data ?? []) {
    prefsByUser.set(p.user_id, {
      contestRemindersEnabled: p.contest_reminders_enabled,
      contestMinutesBefore: p.contest_minutes_before,
      deadlineRemindersEnabled: p.deadline_reminders_enabled,
      deadlineHoursBefore: p.deadline_hours_before,
      dailyNudgeTime: p.daily_nudge_time,
      streakNudgeTime: p.streak_nudge_time,
      quietStart: p.quiet_start,
      quietEnd: p.quiet_end,
    });
  }

  // Load activity and streak protections only for users who configured a streak nudge time.
  const streakNudgeUserIds = userIds.filter((uid) =>
    Boolean(prefsByUser.get(uid)?.streakNudgeTime),
  );
  const activityByUser = new Map<string, ActivityEventInput[]>();
  const protectionsByUser = new Map<string, StreakProtectionInput[]>();
  if (streakNudgeUserIds.length > 0) {
    const [actRes, protRes] = await Promise.all([
      admin
        .from("activity_events")
        .select("user_id, source, day, points")
        .in("user_id", streakNudgeUserIds),
      admin
        .from("streak_protections")
        .select("user_id, kind, start_day, end_day")
        .in("user_id", streakNudgeUserIds),
    ]);
    for (const row of actRes.data ?? []) {
      const list = activityByUser.get(row.user_id) ?? [];
      list.push({
        source: row.source as ActivitySource,
        day: row.day,
        points: row.points,
      });
      activityByUser.set(row.user_id, list);
    }
    for (const row of protRes.data ?? []) {
      const list = protectionsByUser.get(row.user_id) ?? [];
      list.push({
        kind: row.kind as ProtectionKind,
        startDay: row.start_day,
        endDay: row.end_day,
      });
      protectionsByUser.set(row.user_id, list);
    }
  }

  const overridesByUser = new Map<string, Map<number, boolean>>();
  for (const o of overridesRes.data ?? []) {
    const map = overridesByUser.get(o.user_id) ?? new Map<number, boolean>();
    map.set(o.contest_id, o.enabled);
    overridesByUser.set(o.user_id, map);
  }

  const pendingUpsolveByUser = new Map<string, number>();
  for (const item of upsolveRes.data ?? []) {
    pendingUpsolveByUser.set(item.user_id, (pendingUpsolveByUser.get(item.user_id) ?? 0) + 1);
  }

  const allPlanned: PlannedOutboxRow[] = [];

  for (const userId of userIds) {
    const channels = channelsByUser.get(userId) ?? [];
    const prefs = prefsByUser.get(userId) ?? DEFAULT_NOTIFICATION_PREFS;
    const timezone = tzByUser.get(userId) ?? "Asia/Kolkata";
    const overrides = overridesByUser.get(userId) ?? new Map<number, boolean>();

    const contestRows = planContestReminders({
      userId,
      contests,
      prefs,
      channels,
      contestOverrides: overrides,
      now,
      timezone,
    });
    allPlanned.push(...contestRows);

    const deadlineRows = planDeadlineReminders({
      userId,
      deadlines: deadlinesByUser.get(userId) ?? [],
      prefs,
      channels,
      now,
      timezone,
      siteUrl,
    });
    allPlanned.push(...deadlineRows);

    const pendingCount = pendingUpsolveByUser.get(userId) ?? 0;
    const nudgeRows = planUpsolveNudge({
      userId,
      pendingUpsolveCount: pendingCount,
      prefs,
      channels,
      now,
      timezone,
      siteUrl,
    });
    allPlanned.push(...nudgeRows);

    if (prefs.streakNudgeTime) {
      const summary = summarizeActivityByDay(activityByUser.get(userId) ?? []);
      const streak = computeStreak({
        totalsByDay: summary.totalsByDay,
        protections: protectionsByUser.get(userId) ?? [],
        clock: new FakeClock(now.getTime()),
        timezone,
      });
      const streakRows = planStreakNudge({
        userId,
        todayPoints: streak.todayPoints,
        todayProtected: streak.todayProtected,
        currentStreak: streak.currentStreak,
        prefs,
        channels,
        now,
        timezone,
        siteUrl,
      });
      allPlanned.push(...streakRows);
    }
  }

  let upserted = 0;
  for (const batch of chunkArray(allPlanned, 200)) {
    const rpcRows = batch.map((r) => ({
      user_id: r.userId,
      channel_id: r.channelId,
      dedupe_key: r.dedupeKey,
      kind: r.kind,
      payload: r.payload as unknown as Json,
      send_at: r.sendAt.toISOString(),
    }));
    const { data, error } = await admin.rpc("upsert_pending_outbox_rows", {
      p_rows: rpcRows as unknown as Json,
    });
    if (!error && typeof data === "number") {
      upserted += data;
    }
  }

  return {
    usersScanned: userIds.length,
    planned: allPlanned.length,
    upserted,
  };
}

/**
 * Outbox dispatcher (SPEC §8.7):
 * Claims due rows with `FOR UPDATE SKIP LOCKED`, drops stale contest reminders (> 5 min late),
 * delivers via encrypted channel adapters, retries with exponential backoff (up to 5 attempts),
 * and auto-disables channels after 3 consecutive failures.
 */
export async function dispatchDueReminders(
  options: { now?: Date; batchLimit?: number; budgetMs?: number } = {},
): Promise<DispatchRemindersReport> {
  const admin = createSupabaseAdminClient();
  const startedAt = Date.now();
  const batchLimit = options.batchLimit ?? 50;
  const budgetMs = options.budgetMs ?? 45_000;

  const report: DispatchRemindersReport = {
    claimed: 0,
    sent: 0,
    dropped: 0,
    retried: 0,
    failed: 0,
    channelsDisabled: 0,
  };

  while (Date.now() - startedAt < budgetMs) {
    const { data: claimedRows, error: claimErr } = await admin.rpc("claim_due_notifications", {
      p_limit: batchLimit,
      p_lease: "2 minutes",
    });

    if (claimErr || claimedRows.length === 0) {
      break;
    }

    report.claimed += claimedRows.length;

    const channelIds = [...new Set(claimedRows.map((r) => r.channel_id))];
    // Server-only dispatch fetch: explicit columns including encrypted `config`.
    const { data: channelRows } = await admin
      .from("notification_channels")
      .select("id, user_id, type, config, enabled, verified_at, failure_count")
      .in("id", channelIds);

    const channelStateMap = new Map(
      (channelRows ?? []).map((c) => [
        c.id,
        {
          id: c.id,
          userId: c.user_id,
          type: c.type as ChannelType,
          config: c.config,
          enabled: c.enabled,
          verifiedAt: c.verified_at,
          failureCount: c.failure_count,
        },
      ]),
    );

    for (const row of claimedRows) {
      if (Date.now() - startedAt >= budgetMs) {
        // Release remaining claimed rows' leases so next run picks them up promptly
        await admin
          .from("notification_outbox")
          .update({ locked_until: null })
          .eq("id", row.id)
          .eq("status", "pending");
        continue;
      }

      const now = options.now ?? new Date();
      const decision = decideDispatch(
        {
          kind: row.kind as ReminderKind,
          sendAt: new Date(row.send_at),
          attempts: row.attempts,
        },
        now,
      );

      if (decision.action === "drop") {
        await admin
          .from("notification_outbox")
          .update({
            status: "dropped",
            locked_until: null,
            next_attempt_at: null,
            last_error: decision.reason,
          })
          .eq("id", row.id);
        report.dropped += 1;
        continue;
      }

      const channel = channelStateMap.get(row.channel_id);
      if (!channel || !channel.enabled || !channel.verifiedAt) {
        await admin
          .from("notification_outbox")
          .update({
            status: "dropped",
            locked_until: null,
            next_attempt_at: null,
            last_error: "channel_disabled",
          })
          .eq("id", row.id);
        report.dropped += 1;
        continue;
      }

      const parsedPayload = ReminderPayloadSchema.safeParse(row.payload);
      if (!parsedPayload.success) {
        await admin
          .from("notification_outbox")
          .update({
            status: "failed",
            locked_until: null,
            next_attempt_at: null,
            last_error: "invalid_payload",
          })
          .eq("id", row.id);
        report.failed += 1;
        continue;
      }

      const sendResult = await dispatchToEncryptedChannel({
        userId: channel.userId,
        channelType: channel.type,
        encryptedConfig: channel.config,
        message: parsedPayload.data,
      });

      const nextAttempts = row.attempts + 1;

      if (sendResult.ok) {
        const sentIso = now.toISOString();
        await Promise.all([
          admin
            .from("notification_outbox")
            .update({
              status: "sent",
              sent_at: sentIso,
              attempts: nextAttempts,
              locked_until: null,
              next_attempt_at: null,
              last_error: null,
            })
            .eq("id", row.id),
          admin
            .from("notification_channels")
            .update({
              failure_count: 0,
              disabled_reason: null,
              last_success_at: sentIso,
            })
            .eq("id", channel.id),
        ]);
        channel.failureCount = 0;
        report.sent += 1;
      } else {
        const retryPlan = planRetryAfterFailure(
          nextAttempts,
          sendResult.retryable,
          sendResult.retryAfterMs,
          now,
        );
        const health = nextChannelState(channel.failureCount, {
          ok: false,
          error: sendResult.error,
          permanentGone: sendResult.permanentGone,
        });

        await Promise.all([
          admin
            .from("notification_outbox")
            .update({
              status: retryPlan.status,
              attempts: nextAttempts,
              next_attempt_at: retryPlan.nextAttemptAt?.toISOString() ?? null,
              locked_until: null,
              last_error: sendResult.error.slice(0, 512),
            })
            .eq("id", row.id),
          admin
            .from("notification_channels")
            .update({
              failure_count: health.failureCount,
              enabled: health.enabled,
              disabled_reason: health.disabledReason,
            })
            .eq("id", channel.id),
        ]);

        channel.failureCount = health.failureCount;
        channel.enabled = health.enabled;

        if (!health.enabled) {
          report.channelsDisabled += 1;
        }
        if (retryPlan.status === "pending") {
          report.retried += 1;
        } else {
          report.failed += 1;
        }
      }
    }

    if (claimedRows.length < batchLimit) {
      break;
    }
  }

  return report;
}

export async function runRemindersCron(now: Date = new Date()): Promise<RemindersCronReport> {
  const generate = await generateReminders(now);
  const dispatch = await dispatchDueReminders({ now });
  return { generate, dispatch };
}
