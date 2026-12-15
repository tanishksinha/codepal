export type HackathonStatus = "saved" | "registered" | "building" | "submitted" | "archived";
export type ActiveHackathonColumn = Exclude<HackathonStatus, "archived">;
export type HackathonMode = "online" | "offline" | "hybrid";
export type HackathonSource = "manual" | "link" | "ctftime" | "devpost";
export type HackathonOutcome = "won" | "placed" | "submitted" | "did_not_submit" | "skipped";
export type DeadlineKind = "idea" | "final" | "event" | "custom";

export const ACTIVE_COLUMNS: readonly ActiveHackathonColumn[] = [
  "saved",
  "registered",
  "building",
  "submitted",
] as const;

export const COLUMN_LABELS: Record<ActiveHackathonColumn, string> = {
  saved: "Saved",
  registered: "Registered",
  building: "Building",
  submitted: "Submitted",
};

export const OUTCOME_LABELS: Record<HackathonOutcome, string> = {
  won: "Won",
  placed: "Placed",
  submitted: "Submitted",
  did_not_submit: "Did not submit",
  skipped: "Skipped",
};

export const DEADLINE_KIND_LABELS: Record<DeadlineKind, string> = {
  idea: "Idea / PPT",
  final: "Final submission",
  event: "Event date",
  custom: "Custom",
};

export const DEFAULT_CHECKLIST_ITEMS: readonly string[] = [
  "Form team",
  "Idea doc or PPT",
  "Repo created",
  "Demo video",
  "Deployed link",
  "Submission filed",
] as const;

export interface HackathonCardDeadline {
  id: string;
  kind: DeadlineKind;
  label: string;
  dueAt: string;
  done: boolean;
}

export type DeadlineUrgency = "far" | "upcoming" | "soon" | "urgent" | "past";
export type DeadlineChipTone = "neutral" | "warning" | "danger" | "muted";
export type DeadlineChipIcon = "calendar" | "clock" | "alert" | "history";

export interface DeadlineChipState {
  urgency: DeadlineUrgency;
  tone: DeadlineChipTone;
  icon: DeadlineChipIcon;
  label: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const THREE_DAYS_MS = 72 * HOUR_MS;
const SEVEN_DAYS_MS = 7 * DAY_MS;

function formatCompactDuration(ms: number): string {
  const totalMinutes = Math.max(1, Math.floor(ms / 60_000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days >= 7) {
    return `${String(days)}d`;
  }
  if (days >= 1) {
    return hours > 0 ? `${String(days)}d ${String(hours)}h` : `${String(days)}d`;
  }
  if (hours >= 1) {
    return minutes > 0 ? `${String(hours)}h ${String(minutes)}m` : `${String(hours)}h`;
  }
  return `${String(minutes)}m`;
}

/**
 * Classifies a deadline into chip tone + icon + words (SPEC section 8.4):
 * - neutral beyond 7 days (and 72h..7d)
 * - amber (warning) under 72 hours
 * - red (danger) under 24 hours
 * - grey (muted) when past
 * Always returns icon + words, never color alone.
 */
export function getDeadlineChipState(dueAtIso: string, now: Date = new Date()): DeadlineChipState {
  const dueMs = new Date(dueAtIso).getTime();
  if (!Number.isFinite(dueMs)) {
    return {
      urgency: "past",
      tone: "muted",
      icon: "history",
      label: "Invalid date",
    };
  }

  const diffMs = dueMs - now.getTime();
  if (diffMs <= 0) {
    const overdueMs = Math.abs(diffMs);
    const ago = overdueMs < HOUR_MS ? "Past due" : `Past due (${formatCompactDuration(overdueMs)})`;
    return {
      urgency: "past",
      tone: "muted",
      icon: "history",
      label: ago,
    };
  }

  if (diffMs <= DAY_MS) {
    return {
      urgency: "urgent",
      tone: "danger",
      icon: "alert",
      label: `Due in ${formatCompactDuration(diffMs)}`,
    };
  }

  if (diffMs <= THREE_DAYS_MS) {
    return {
      urgency: "soon",
      tone: "warning",
      icon: "clock",
      label: `Due in ${formatCompactDuration(diffMs)}`,
    };
  }

  if (diffMs <= SEVEN_DAYS_MS) {
    return {
      urgency: "upcoming",
      tone: "neutral",
      icon: "calendar",
      label: `In ${formatCompactDuration(diffMs)}`,
    };
  }

  return {
    urgency: "far",
    tone: "neutral",
    icon: "calendar",
    label: `In ${formatCompactDuration(diffMs)}`,
  };
}

/**
 * Selects the nearest open (`done === false`) deadline for a card.
 * Prefers the soonest upcoming deadline; if all open deadlines are past, returns the most recent overdue one.
 */
export function pickNearestOpenDeadline(
  deadlines: readonly HackathonCardDeadline[],
  now: Date = new Date(),
): HackathonCardDeadline | null {
  const open = deadlines.filter((d) => !d.done);
  if (open.length === 0) return null;

  const nowMs = now.getTime();
  const upcoming: Array<{ item: HackathonCardDeadline; dueMs: number }> = [];
  const overdue: Array<{ item: HackathonCardDeadline; dueMs: number }> = [];

  for (const item of open) {
    const dueMs = new Date(item.dueAt).getTime();
    if (!Number.isFinite(dueMs)) continue;
    if (dueMs > nowMs) {
      upcoming.push({ item, dueMs });
    } else {
      overdue.push({ item, dueMs });
    }
  }

  if (upcoming.length > 0) {
    upcoming.sort((a, b) => a.dueMs - b.dueMs);
    return upcoming[0]?.item ?? null;
  }

  if (overdue.length > 0) {
    overdue.sort((a, b) => b.dueMs - a.dueMs);
    return overdue[0]?.item ?? null;
  }

  return null;
}

/**
 * Sorts cards for the List view toggle:
 * 1) Cards with upcoming open deadlines (soonest first)
 * 2) Cards with only overdue open deadlines (most recent overdue first)
 * 3) Cards with no open deadlines (alphabetical by title)
 */
export function sortCardsByNearestDeadline<
  T extends { id: string; title: string; deadlines: readonly HackathonCardDeadline[] },
>(cards: readonly T[], now: Date = new Date()): T[] {
  const nowMs = now.getTime();
  const enriched = cards.map((card) => {
    const nearest = pickNearestOpenDeadline(card.deadlines, now);
    const dueMs = nearest ? new Date(nearest.dueAt).getTime() : null;
    const bucket = dueMs === null ? 2 : dueMs > nowMs ? 0 : 1;
    return { card, bucket, dueMs };
  });

  enriched.sort((a, b) => {
    if (a.bucket !== b.bucket) return a.bucket - b.bucket;
    if (a.bucket === 0 && a.dueMs !== null && b.dueMs !== null && a.dueMs !== b.dueMs) {
      return a.dueMs - b.dueMs;
    }
    if (a.bucket === 1 && a.dueMs !== null && b.dueMs !== null && a.dueMs !== b.dueMs) {
      return b.dueMs - a.dueMs;
    }
    return a.card.title.localeCompare(b.card.title);
  });

  return enriched.map((e) => e.card);
}

/** Derives a concise human-readable source badge label from source kind and URL. */
export function deriveSourceLabel(source: HackathonSource, url: string | null): string {
  if (source === "ctftime") return "CTFtime";
  if (source === "devpost") return "Devpost";
  if (source === "manual") return "Manual";

  if (url) {
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
      if (host === "unstop.com" || host.endsWith(".unstop.com")) return "Unstop";
      if (host === "devfolio.co" || host.endsWith(".devfolio.co")) return "Devfolio";
      if (host === "devpost.com" || host.endsWith(".devpost.com")) return "Devpost";
      if (host === "ctftime.org" || host.endsWith(".ctftime.org")) return "CTFtime";
      if (host === "mlh.io" || host.endsWith(".mlh.io")) return "MLH";
      if (host === "dorahacks.io" || host.endsWith(".dorahacks.io")) return "DoraHacks";
      return host.slice(0, 32);
    } catch {
      return "Link";
    }
  }

  return "Link";
}

export function formatDeadlineLocal(dueAtIso: string, timezone: string): string {
  const date = new Date(dueAtIso);
  if (!Number.isFinite(date.getTime())) return "Invalid date";
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZoneName: "short",
    }).format(date);
    if (timezone === "Asia/Kolkata") {
      return formatted.replace(/GMT\+5:30/i, "IST");
    }
    return formatted;
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  }
}
