export const REMINDER_CONFIG = {
  /** Default contest reminder offsets in minutes before contest start (24 h, 1 h, 10 min). */
  defaultContestOffsetsMinutes: [1440, 60, 10] as const,
  /** Selectable UI preset offsets in minutes (24 h, 3 h, 1 h, 30 min, 10 min). */
  contestOffsetPresetsMinutes: [1440, 180, 60, 30, 10] as const,
  /** Maximum offset allowed by schema (7 days in minutes). */
  maxContestOffsetMinutes: 10_080,
  /** Horizon ahead of `now` for generating contest reminder outbox rows. */
  contestHorizonHours: 26,
  /** Contest reminders older than 5 minutes past `send_at` are dropped, not sent stale (SPEC §8.7). */
  contestStaleDropMinutes: 5,
  /** Daily upsolve nudges older than 60 minutes past their scheduled time are dropped. */
  upsolveNudgeStaleDropMinutes: 60,
  /** Maximum total delivery attempts before marking an outbox row `failed`. */
  maxDispatchAttempts: 5,
  /** Exponential retry backoff delays in seconds after failed attempts 1..4. */
  retryBackoffSeconds: [30, 60, 120, 240] as const,
  /** Maximum backoff cap when honoring a provider's Retry-After header. */
  maxRetryAfterMs: 10 * 60_000,
  /** Consecutive delivery failures before auto-disabling a channel (SPEC §8.7). */
  channelDisableFailureThreshold: 3,
} as const;

export type ChannelType = "telegram" | "discord" | "email" | "webpush";
export type ReminderKind = "contest" | "upsolve_nudge" | "test";
export type OutboxStatus = "pending" | "sent" | "dropped" | "failed";
