import {
  REMINDER_CONFIG,
  type ChannelType,
  type OutboxStatus,
  type ReminderKind,
} from "@/config/reminders";

export interface ReminderChannelInfo {
  id: string;
  type: ChannelType;
  enabled: boolean;
  verifiedAt: string | null;
}

export interface ReminderContestInfo {
  id: number;
  name: string;
  phase: string;
  startTime: string | null;
}

export interface ReminderDeadlineInfo {
  id: string;
  cardId: string;
  cardTitle: string;
  cardUrl: string | null;
  label: string;
  dueAt: string;
  done: boolean;
}

export interface ReminderPrefsInfo {
  contestRemindersEnabled: boolean;
  contestMinutesBefore: readonly number[];
  deadlineRemindersEnabled?: boolean;
  deadlineHoursBefore?: readonly number[];
  dailyNudgeTime: string | null;
  streakNudgeTime?: string | null;
  quietStart: string | null;
  quietEnd: string | null;
}

export interface ReminderPayload {
  title: string;
  body: string;
  url: string;
  contestId?: number;
  deadlineId?: string;
  cardId?: string;
  minutesBefore?: number;
  hoursBefore?: number;
}

export interface PlannedOutboxRow {
  userId: string;
  channelId: string;
  dedupeKey: string;
  kind: ReminderKind;
  payload: ReminderPayload;
  sendAt: Date;
}

/** Parses `"HH:MM"` or `"HH:MM:SS"` into minutes since midnight (`0..1439`). Returns `null` if invalid. */
export function parseTimeToMinutes(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

interface LocalClockParts {
  dayKey: string;
  minutesSinceMidnight: number;
  hhmm: string;
  tzLabel: string;
}

function getLocalClockParts(instant: Date, timezone: string): LocalClockParts {
  const safeTz = (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(instant);
      return timezone;
    } catch {
      return "UTC";
    }
  })();

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).formatToParts(instant);

  const getPart = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";

  const year = getPart("year");
  const month = getPart("month");
  const day = getPart("day");
  const hourStr = getPart("hour");
  const minuteStr = getPart("minute");
  const rawTzName = getPart("timeZoneName");

  const hour = Number(hourStr);
  const minute = Number(minuteStr);

  // Normalize ICU's "GMT+5:30" on Windows/Node to "IST" for Asia/Kolkata (SPEC §8.7 example).
  const tzLabel =
    safeTz === "Asia/Kolkata" && /^GMT\+5:30$/i.test(rawTzName) ? "IST" : rawTzName || safeTz;

  return {
    dayKey: `${year}-${month}-${day}`,
    minutesSinceMidnight: hour * 60 + minute,
    hhmm: `${hourStr}:${minuteStr}`,
    tzLabel,
  };
}

/**
 * Checks whether `instant` falls inside the user's `[quietStart, quietEnd)` window in `timezone`.
 * Supports midnight-wrapping windows (e.g., `23:00` to `07:00`) and DST-observing zones.
 */
export function isInQuietHours(
  instant: Date,
  quietStart: string | null,
  quietEnd: string | null,
  timezone: string,
): boolean {
  const startMin = parseTimeToMinutes(quietStart);
  const endMin = parseTimeToMinutes(quietEnd);
  if (startMin === null || endMin === null || startMin === endMin) {
    return false;
  }

  const { minutesSinceMidnight } = getLocalClockParts(instant, timezone);
  if (startMin < endMin) {
    return minutesSinceMidnight >= startMin && minutesSinceMidnight < endMin;
  }
  // Wraps across midnight (e.g., 23:00 -> 07:00)
  return minutesSinceMidnight >= startMin || minutesSinceMidnight < endMin;
}

export function formatOffsetLabel(minutesBefore: number): string {
  if (minutesBefore % 60 === 0 && minutesBefore >= 60) {
    return `${String(minutesBefore / 60)} h`;
  }
  return `${String(minutesBefore)} min`;
}

export function renderContestReminder(input: {
  contest: ReminderContestInfo;
  minutesBefore: number;
  timezone: string;
}): ReminderPayload {
  const { contest, minutesBefore, timezone } = input;
  const startDate = contest.startTime ? new Date(contest.startTime) : new Date();
  const clock = getLocalClockParts(startDate, timezone);
  const offsetLabel = formatOffsetLabel(minutesBefore);
  const url = `https://codeforces.com/contestRegistration/${String(contest.id)}`;

  return {
    title: `${contest.name} in ${offsetLabel}`,
    body: `${contest.name} starts in ${offsetLabel} (${clock.hhmm} ${clock.tzLabel}). Register: ${url}`,
    url,
    contestId: contest.id,
    minutesBefore,
  };
}

export function planContestReminders(input: {
  userId: string;
  contests: readonly ReminderContestInfo[];
  prefs: ReminderPrefsInfo;
  channels: readonly ReminderChannelInfo[];
  contestOverrides: ReadonlyMap<number, boolean>;
  now: Date;
  timezone: string;
}): PlannedOutboxRow[] {
  const { userId, contests, prefs, channels, contestOverrides, now, timezone } = input;
  if (!prefs.contestRemindersEnabled) return [];

  const activeChannels = channels.filter((c) => c.enabled && c.verifiedAt !== null);
  if (activeChannels.length === 0) return [];

  const uniqueOffsets = [...new Set(prefs.contestMinutesBefore)]
    .filter((m) => Number.isInteger(m) && m >= 1 && m <= REMINDER_CONFIG.maxContestOffsetMinutes)
    .sort((a, b) => b - a);
  if (uniqueOffsets.length === 0) return [];

  const nowMs = now.getTime();
  const minSendMs = nowMs - REMINDER_CONFIG.contestStaleDropMinutes * 60_000;
  const maxSendMs = nowMs + REMINDER_CONFIG.contestHorizonHours * 3_600_000;

  const rows: PlannedOutboxRow[] = [];

  for (const contest of contests) {
    if (contest.phase !== "BEFORE" || !contest.startTime) continue;
    // Default ON unless explicitly muted per contest
    if (contestOverrides.get(contest.id) === false) continue;

    const startMs = new Date(contest.startTime).getTime();
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue;

    for (const minutesBefore of uniqueOffsets) {
      const sendMs = startMs - minutesBefore * 60_000;
      if (sendMs < minSendMs || sendMs > maxSendMs) continue;

      const sendAt = new Date(sendMs);
      if (isInQuietHours(sendAt, prefs.quietStart, prefs.quietEnd, timezone)) continue;

      const payload = renderContestReminder({ contest, minutesBefore, timezone });

      for (const channel of activeChannels) {
        rows.push({
          userId,
          channelId: channel.id,
          dedupeKey: `contest:${String(contest.id)}:${String(minutesBefore)}:${userId}:${channel.id}`,
          kind: "contest",
          payload,
          sendAt,
        });
      }
    }
  }

  return rows;
}

export function planUpsolveNudge(input: {
  userId: string;
  pendingUpsolveCount: number;
  prefs: ReminderPrefsInfo;
  channels: readonly ReminderChannelInfo[];
  now: Date;
  timezone: string;
  siteUrl: string;
}): PlannedOutboxRow[] {
  const { userId, pendingUpsolveCount, prefs, channels, now, timezone, siteUrl } = input;
  if (pendingUpsolveCount <= 0) return [];

  const targetMinutes = parseTimeToMinutes(prefs.dailyNudgeTime);
  if (targetMinutes === null) return [];

  const activeChannels = channels.filter((c) => c.enabled && c.verifiedAt !== null);
  if (activeChannels.length === 0) return [];

  const clock = getLocalClockParts(now, timezone);
  const diffMinutes = clock.minutesSinceMidnight - targetMinutes;
  if (diffMinutes < 0 || diffMinutes > REMINDER_CONFIG.upsolveNudgeStaleDropMinutes) {
    return [];
  }

  const scheduledAt = new Date(now.getTime() - diffMinutes * 60_000);
  if (isInQuietHours(scheduledAt, prefs.quietStart, prefs.quietEnd, timezone)) {
    return [];
  }

  const cleanBase = siteUrl.replace(/\/+$/, "");
  const url = `${cleanBase}/upsolve`;
  const noun = pendingUpsolveCount === 1 ? "problem" : "problems";
  const payload: ReminderPayload = {
    title: "Daily upsolve queue",
    body: `You have ${String(pendingUpsolveCount)} pending ${noun} in your upsolve queue. Open: ${url}`,
    url,
  };

  return activeChannels.map((channel) => ({
    userId,
    channelId: channel.id,
    dedupeKey: `upsolve-nudge:${clock.dayKey}:${userId}:${channel.id}`,
    kind: "upsolve_nudge" as const,
    payload,
    sendAt: scheduledAt,
  }));
}

export function planStreakNudge(input: {
  userId: string;
  todayPoints: number;
  todayProtected: boolean;
  currentStreak: number;
  prefs: ReminderPrefsInfo;
  channels: readonly ReminderChannelInfo[];
  now: Date;
  timezone: string;
  siteUrl: string;
}): PlannedOutboxRow[] {
  const {
    userId,
    todayPoints,
    todayProtected,
    currentStreak,
    prefs,
    channels,
    now,
    timezone,
    siteUrl,
  } = input;
  if (todayPoints > 0 || todayProtected) return [];

  const targetMinutes = parseTimeToMinutes(prefs.streakNudgeTime);
  if (targetMinutes === null) return [];

  const activeChannels = channels.filter((c) => c.enabled && c.verifiedAt !== null);
  if (activeChannels.length === 0) return [];

  const clock = getLocalClockParts(now, timezone);
  const diffMinutes = clock.minutesSinceMidnight - targetMinutes;
  if (diffMinutes < 0 || diffMinutes > REMINDER_CONFIG.streakNudgeStaleDropMinutes) {
    return [];
  }

  const scheduledAt = new Date(now.getTime() - diffMinutes * 60_000);
  if (isInQuietHours(scheduledAt, prefs.quietStart, prefs.quietEnd, timezone)) {
    return [];
  }

  const cleanBase = siteUrl.replace(/\/+$/, "");
  const url = `${cleanBase}/activity`;
  const body =
    currentStreak > 0
      ? `Your ${String(currentStreak)}-day streak is at risk — no activity points logged today yet. Open: ${url}`
      : `No activity points logged today yet — solve a problem or log a session. Open: ${url}`;

  const payload: ReminderPayload = {
    title: currentStreak > 0 ? "Streak at risk" : "Daily activity check-in",
    body,
    url,
  };

  return activeChannels.map((channel) => ({
    userId,
    channelId: channel.id,
    dedupeKey: `streak:${clock.dayKey}:${userId}:${channel.id}`,
    kind: "streak_nudge" as const,
    payload,
    sendAt: scheduledAt,
  }));
}

export function renderDeadlineReminder(input: {
  deadline: ReminderDeadlineInfo;
  hoursBefore: number;
  timezone: string;
  siteUrl: string;
}): ReminderPayload {
  const { deadline, hoursBefore, timezone, siteUrl } = input;
  const dueDate = new Date(deadline.dueAt);
  const clock = getLocalClockParts(dueDate, timezone);
  const cleanBase = siteUrl.replace(/\/+$/, "");
  const fallbackUrl = `${cleanBase}/hackathons?card=${encodeURIComponent(deadline.cardId)}`;
  const url = deadline.cardUrl || fallbackUrl;

  return {
    title: `${deadline.cardTitle}: ${deadline.label} in ${String(hoursBefore)} h`,
    body: `${deadline.cardTitle} — ${deadline.label} is due in ${String(hoursBefore)} h (${clock.hhmm} ${clock.tzLabel}). Open: ${url}`,
    url,
    deadlineId: deadline.id,
    cardId: deadline.cardId,
    hoursBefore,
  };
}

export function planDeadlineReminders(input: {
  userId: string;
  deadlines: readonly ReminderDeadlineInfo[];
  prefs: ReminderPrefsInfo;
  channels: readonly ReminderChannelInfo[];
  now: Date;
  timezone: string;
  siteUrl: string;
}): PlannedOutboxRow[] {
  const { userId, deadlines, prefs, channels, now, timezone, siteUrl } = input;
  if (prefs.deadlineRemindersEnabled === false) return [];

  const activeChannels = channels.filter((c) => c.enabled && c.verifiedAt !== null);
  if (activeChannels.length === 0) return [];

  const rawOffsets = prefs.deadlineHoursBefore ?? REMINDER_CONFIG.defaultDeadlineOffsetsHours;
  const uniqueOffsets = [...new Set(rawOffsets)]
    .filter((h) => Number.isInteger(h) && h >= 1 && h <= REMINDER_CONFIG.maxDeadlineOffsetHours)
    .sort((a, b) => b - a);
  if (uniqueOffsets.length === 0) return [];

  const nowMs = now.getTime();
  const minSendMs = nowMs - REMINDER_CONFIG.deadlineStaleDropMinutes * 60_000;
  const maxSendMs = nowMs + REMINDER_CONFIG.deadlineHorizonHours * 3_600_000;

  const rows: PlannedOutboxRow[] = [];

  for (const deadline of deadlines) {
    if (deadline.done) continue;
    const dueMs = new Date(deadline.dueAt).getTime();
    if (!Number.isFinite(dueMs) || dueMs <= nowMs) continue;
    const dueEpochSec = Math.floor(dueMs / 1000);

    for (const hoursBefore of uniqueOffsets) {
      const sendMs = dueMs - hoursBefore * 3_600_000;
      if (sendMs < minSendMs || sendMs > maxSendMs) continue;

      const sendAt = new Date(sendMs);
      if (isInQuietHours(sendAt, prefs.quietStart, prefs.quietEnd, timezone)) continue;

      const payload = renderDeadlineReminder({ deadline, hoursBefore, timezone, siteUrl });

      for (const channel of activeChannels) {
        rows.push({
          userId,
          channelId: channel.id,
          dedupeKey: `deadline:${deadline.id}:${String(dueEpochSec)}:${String(hoursBefore)}h:${userId}:${channel.id}`,
          kind: "deadline",
          payload,
          sendAt,
        });
      }
    }
  }

  return rows;
}

export type DispatchDecision =
  | { action: "send" }
  | {
      action: "drop";
      reason:
        | "stale_contest_reminder"
        | "stale_deadline_reminder"
        | "stale_upsolve_nudge"
        | "stale_streak_nudge";
    };

export function decideDispatch(
  row: { kind: ReminderKind; sendAt: Date; attempts: number },
  now: Date,
): DispatchDecision {
  const latenessMs = now.getTime() - row.sendAt.getTime();
  if (row.kind === "contest" && latenessMs > REMINDER_CONFIG.contestStaleDropMinutes * 60_000) {
    return { action: "drop", reason: "stale_contest_reminder" };
  }
  if (row.kind === "deadline" && latenessMs > REMINDER_CONFIG.deadlineStaleDropMinutes * 60_000) {
    return { action: "drop", reason: "stale_deadline_reminder" };
  }
  if (
    row.kind === "upsolve_nudge" &&
    latenessMs > REMINDER_CONFIG.upsolveNudgeStaleDropMinutes * 60_000
  ) {
    return { action: "drop", reason: "stale_upsolve_nudge" };
  }
  if (
    row.kind === "streak_nudge" &&
    latenessMs > REMINDER_CONFIG.streakNudgeStaleDropMinutes * 60_000
  ) {
    return { action: "drop", reason: "stale_streak_nudge" };
  }
  return { action: "send" };
}

export interface RetryPlan {
  status: Extract<OutboxStatus, "pending" | "failed">;
  nextAttemptAt: Date | null;
}

export function planRetryAfterFailure(
  attemptsAfterFailure: number,
  retryable: boolean,
  retryAfterMs: number | undefined,
  now: Date,
): RetryPlan {
  if (!retryable || attemptsAfterFailure >= REMINDER_CONFIG.maxDispatchAttempts) {
    return { status: "failed", nextAttemptAt: null };
  }

  const idx = Math.max(
    0,
    Math.min(attemptsAfterFailure - 1, REMINDER_CONFIG.retryBackoffSeconds.length - 1),
  );
  const baseDelayMs = (REMINDER_CONFIG.retryBackoffSeconds[idx] ?? 240) * 1000;
  const delayMs = Math.min(
    REMINDER_CONFIG.maxRetryAfterMs,
    Math.max(baseDelayMs, retryAfterMs ?? 0),
  );

  return {
    status: "pending",
    nextAttemptAt: new Date(now.getTime() + delayMs),
  };
}

export interface ChannelHealthUpdate {
  failureCount: number;
  enabled: boolean;
  disabledReason: string | null;
}

export function nextChannelState(
  currentFailureCount: number,
  outcome: { ok: true } | { ok: false; error: string; permanentGone?: boolean },
): ChannelHealthUpdate {
  if (outcome.ok) {
    return {
      failureCount: 0,
      enabled: true,
      disabledReason: null,
    };
  }

  const nextCount = currentFailureCount + 1;
  const trimmedError = outcome.error.trim().slice(0, 180) || "Delivery failed";

  if (outcome.permanentGone) {
    return {
      failureCount: Math.max(nextCount, REMINDER_CONFIG.channelDisableFailureThreshold),
      enabled: false,
      disabledReason: trimmedError,
    };
  }

  if (nextCount >= REMINDER_CONFIG.channelDisableFailureThreshold) {
    return {
      failureCount: nextCount,
      enabled: false,
      disabledReason:
        `Disabled after ${String(REMINDER_CONFIG.channelDisableFailureThreshold)} consecutive failed sends: ${trimmedError}`.slice(
          0,
          256,
        ),
    };
  }

  return {
    failureCount: nextCount,
    enabled: true,
    disabledReason: null,
  };
}
