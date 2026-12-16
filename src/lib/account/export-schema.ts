/**
 * Pure export catalog & redaction helpers (SPEC §8.8, DECISIONS D-039).
 * Kept free of I/O so unit tests can assert complete migration coverage.
 */

export const SHARED_CACHE_TABLES = [
  "cf_contests",
  "cf_problems",
  "cses_problems",
  "opportunities",
] as const;

export const EXPORTED_USER_TABLES = [
  "profiles",
  "sync_state",
  "cf_submissions",
  "upsolve_items",
  "ics_tokens",
  "daily_trio",
  "cses_progress",
  "notification_channels",
  "notification_prefs",
  "notification_outbox",
  "contest_reminders",
  "hackathon_cards",
  "card_deadlines",
  "card_checklist",
  "templates",
  "card_templates",
  "activity_events",
  "streak_protections",
] as const;

export type ExportedUserTable = (typeof EXPORTED_USER_TABLES)[number];

export interface ExportedNotificationChannel {
  id: string;
  type: string;
  hint: string;
  verified_at: string | null;
  enabled: boolean;
  failure_count: number;
  disabled_reason: string | null;
  last_success_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExportedIcsTokenMeta {
  rotated_at: string;
  created_at: string;
  updated_at: string;
}

export interface UserDataExport {
  schemaVersion: 1;
  exportedAt: string;
  user: {
    id: string;
    email: string | null;
  };
  redactions: readonly string[];
  data: Record<ExportedUserTable, unknown[]>;
}

export const EXPORT_REDACTION_NOTES = [
  "notification_channels.config is omitted (masked hints only)",
  "ics_tokens.token is omitted (rotated_at metadata preserved)",
] as const;

export function buildExportFilename(now: Date = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  return `cockpit-export-${day}.json`;
}

export function redactNotificationChannelForExport(row: {
  id: string;
  type: string;
  hint: string;
  verified_at: string | null;
  enabled: boolean;
  failure_count: number;
  disabled_reason: string | null;
  last_success_at: string | null;
  created_at: string;
  updated_at: string;
}): ExportedNotificationChannel {
  return {
    id: row.id,
    type: row.type,
    hint: row.hint,
    verified_at: row.verified_at,
    enabled: row.enabled,
    failure_count: row.failure_count,
    disabled_reason: row.disabled_reason,
    last_success_at: row.last_success_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function redactIcsTokenForExport(row: {
  rotated_at: string;
  created_at: string;
  updated_at: string;
}): ExportedIcsTokenMeta {
  return {
    rotated_at: row.rotated_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
