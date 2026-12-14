export type ContestUrgency = "normal" | "soon" | "imminent" | "live";

const MS_HOUR = 3_600_000;
const MS_DAY = 86_400_000;

export function getContestUrgency(msUntilStart: number): ContestUrgency {
  if (msUntilStart <= 0) return "live";
  if (msUntilStart < 3 * MS_HOUR) return "imminent";
  if (msUntilStart < 24 * MS_HOUR) return "soon";
  return "normal";
}

export function formatCountdown(msUntilStart: number): string {
  const clamped = Math.max(0, Math.floor(msUntilStart / 1000));
  const days = Math.floor(clamped / 86_400);
  const hours = Math.floor((clamped % 86_400) / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  if (days > 0) {
    return `${String(days)}d ${pad(hours)}h ${pad(minutes)}m`;
  }
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatDuration(durationSeconds: number): string {
  const totalMin = Math.max(0, Math.round(durationSeconds / 60));
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours === 0) return `${String(minutes)}m`;
  if (minutes === 0) return `${String(hours)}h`;
  return `${String(hours)}h ${String(minutes)}m`;
}

export function formatLocalStartTime(iso: string, timezone: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone,
      timeZoneName: "short",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
      timeZoneName: "short",
    }).format(date);
  }
}

export function formatLocalDayHeading(iso: string, timezone: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
      timeZone: timezone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(date);
  }
}

export function formatLocalDayKey(iso: string, timezone: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: timezone,
    }).format(date);
  } catch {
    return iso.slice(0, 10);
  }
}

export function formatSyncedAgo(lastSyncedAt: string | null, now: Date = new Date()): string {
  if (!lastSyncedAt) return "never synced";
  const diffMs = Math.max(0, now.getTime() - new Date(lastSyncedAt).getTime());
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return "synced just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `synced ${String(diffMin)} min ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `synced ${String(diffHours)} h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `synced ${String(diffDays)} d ago`;
}

export function formatAgeShort(iso: string, now: Date = new Date()): string {
  const diffDays = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / MS_DAY));
  if (diffDays === 0) return "today";
  if (diffDays === 1) return "1d ago";
  return `${String(diffDays)}d ago`;
}

export interface VerdictChipInfo {
  label: string;
  fullLabel: string;
  tone: "danger" | "warning" | "muted";
}

export function getVerdictChip(verdict: string | null): VerdictChipInfo {
  switch (verdict) {
    case "WRONG_ANSWER":
      return { label: "WA", fullLabel: "Wrong answer", tone: "danger" };
    case "TIME_LIMIT_EXCEEDED":
      return { label: "TLE", fullLabel: "Time limit exceeded", tone: "warning" };
    case "MEMORY_LIMIT_EXCEEDED":
      return { label: "MLE", fullLabel: "Memory limit exceeded", tone: "warning" };
    case "RUNTIME_ERROR":
      return { label: "RE", fullLabel: "Runtime error", tone: "danger" };
    case "COMPILATION_ERROR":
      return { label: "CE", fullLabel: "Compilation error", tone: "muted" };
    case "CHALLENGED":
      return { label: "HACK", fullLabel: "Hacked", tone: "danger" };
    case null:
    case "":
      return { label: "skipped", fullLabel: "Not attempted during contest", tone: "muted" };
    default:
      return { label: verdict.slice(0, 6), fullLabel: verdict, tone: "muted" };
  }
}

export interface CfRankDisplay {
  label: string;
  tokenClass: string;
}

export function getCfRankDisplay(rank: string | null | undefined): CfRankDisplay {
  const normalized = rank?.trim().toLowerCase() ?? "";
  if (!normalized) {
    return { label: "unrated", tokenClass: "text-rank-newbie" };
  }
  if (normalized.includes("grandmaster") || normalized === "tourist") {
    return { label: normalized, tokenClass: "text-rank-grandmaster" };
  }
  if (normalized.includes("candidate master")) {
    return { label: normalized, tokenClass: "text-rank-candidate-master" };
  }
  if (normalized.includes("master")) {
    return { label: normalized, tokenClass: "text-rank-master" };
  }
  if (normalized.includes("expert")) {
    return { label: normalized, tokenClass: "text-rank-expert" };
  }
  if (normalized.includes("specialist")) {
    return { label: normalized, tokenClass: "text-rank-specialist" };
  }
  if (normalized.includes("pupil")) {
    return { label: normalized, tokenClass: "text-rank-pupil" };
  }
  return { label: normalized, tokenClass: "text-rank-newbie" };
}
