import { ACTIVITY_CONFIG, type ProtectionKind } from "@/config/activity";
import type { Clock } from "@/lib/net/clock";
import {
  addDays,
  dayBoundsUtc,
  isValidDayString,
  localClockMinutes,
  localDay,
  monthKey,
} from "./day";

export interface StreakProtectionInput {
  kind: ProtectionKind;
  startDay: string;
  endDay: string | null;
}

export interface StreakRun {
  startDay: string;
  endDay: string;
  length: number;
  protectedDaysUsed: number;
}

export interface StreakSummary {
  today: string;
  todayPoints: number;
  todayProtected: boolean;
  currentStreak: number;
  longestStreak: number;
  atRisk: boolean;
  examModeActive: boolean;
  freezesUsedThisMonth: number;
  freezesLeftThisMonth: number;
  history: StreakRun[];
}

export type FreezeRejectionReason =
  | "invalid_day"
  | "future_or_today"
  | "already_active"
  | "already_frozen"
  | "already_protected"
  | "window_expired"
  | "month_cap_reached";

export type FreezeEligibility = { ok: true } | { ok: false; reason: FreezeRejectionReason };

/**
 * Effective inclusive end day of a protection.
 * Open-ended exam mode (`endDay === null`) auto-ends after 60 days inclusive
 * (`startDay + 59` is day 60; `startDay + 60` is unprotected).
 */
export function effectiveProtectionEndDay(protection: StreakProtectionInput): string {
  if (protection.endDay !== null) {
    return protection.endDay;
  }
  return addDays(protection.startDay, ACTIVITY_CONFIG.examAutoEndDays - 1);
}

/**
 * Returns the protection kind covering `day`, preferring exam/vacation over freeze
 * for display while both skip the day for streak computation.
 */
export function getProtectionKindForDay(
  protections: readonly StreakProtectionInput[],
  day: string,
): ProtectionKind | null {
  let matchedFreeze = false;
  for (const p of protections) {
    const end = effectiveProtectionEndDay(p);
    if (day >= p.startDay && day <= end) {
      if (p.kind === "exam" || p.kind === "vacation") {
        return p.kind;
      }
      matchedFreeze = true;
    }
  }
  return matchedFreeze ? "freeze" : null;
}

export function isExamModeActive(
  protections: readonly StreakProtectionInput[],
  today: string,
): boolean {
  for (const p of protections) {
    if (p.kind !== "exam") continue;
    const end = effectiveProtectionEndDay(p);
    if (today >= p.startDay && today <= end) {
      return true;
    }
  }
  return false;
}

/**
 * Counts freezes spent in a specific calendar month ("YYYY-MM"),
 * keyed by the frozen (missed) day's month.
 */
export function freezesUsedInMonth(
  protections: readonly StreakProtectionInput[],
  targetMonthKey: string,
): number {
  let count = 0;
  for (const p of protections) {
    if (p.kind === "freeze" && monthKey(p.startDay) === targetMonthKey) {
      count += 1;
    }
  }
  return count;
}

function buildProtectedDaySet(
  protections: readonly StreakProtectionInput[],
  minDay: string,
  maxDay: string,
): Set<string> {
  const set = new Set<string>();
  for (const p of protections) {
    const rawEnd = effectiveProtectionEndDay(p);
    const start = p.startDay < minDay ? minDay : p.startDay;
    const end = rawEnd > maxDay ? maxDay : rawEnd;
    if (start > end) continue;
    let cursor = start;
    while (cursor <= end) {
      set.add(cursor);
      cursor = addDays(cursor, 1);
    }
  }
  return set;
}

/**
 * Pure streak computation driven by an injectable Clock and IANA timezone.
 */
export function computeStreak(input: {
  totalsByDay: Readonly<Record<string, number>>;
  protections: readonly StreakProtectionInput[];
  clock: Clock;
  timezone: string;
}): StreakSummary {
  const nowMs = input.clock.now();
  const today = localDay(nowMs, input.timezone);
  const localMinutes = localClockMinutes(nowMs, input.timezone);
  const todayPoints = input.totalsByDay[today] ?? 0;

  const activeDays = Object.entries(input.totalsByDay)
    .filter(([day, pts]) => pts >= ACTIVITY_CONFIG.activeDayMinPoints && day <= today)
    .map(([day]) => day)
    .sort();

  const earliestActive = activeDays[0] ?? today;
  const protectedDays = buildProtectedDaySet(input.protections, earliestActive, today);
  const todayProtected = protectedDays.has(today);
  const examModeActive = isExamModeActive(input.protections, today);

  // Current streak: walk backwards from today. Today with 0 points does not break it.
  let currentStreak = 0;
  if (activeDays.length > 0) {
    let cursor = today;
    if (todayPoints >= ACTIVITY_CONFIG.activeDayMinPoints) {
      currentStreak += 1;
    }
    cursor = addDays(today, -1);

    while (cursor >= earliestActive) {
      const pts = input.totalsByDay[cursor] ?? 0;
      if (pts >= ACTIVITY_CONFIG.activeDayMinPoints) {
        currentStreak += 1;
      } else if (!protectedDays.has(cursor)) {
        break;
      }
      cursor = addDays(cursor, -1);
    }
  }

  // Chronological scan for longest streak and history runs.
  const runs: StreakRun[] = [];
  let openRun: StreakRun | null = null;
  if (activeDays.length > 0) {
    let cursor = earliestActive;
    while (cursor <= today) {
      const pts = input.totalsByDay[cursor] ?? 0;
      if (pts >= ACTIVITY_CONFIG.activeDayMinPoints) {
        if (!openRun) {
          openRun = { startDay: cursor, endDay: cursor, length: 1, protectedDaysUsed: 0 };
        } else {
          openRun.length += 1;
          openRun.endDay = cursor;
        }
      } else if (protectedDays.has(cursor)) {
        if (openRun) {
          openRun.protectedDaysUsed += 1;
        }
      } else if (cursor !== today) {
        if (openRun) {
          runs.push(openRun);
          openRun = null;
        }
      }
      cursor = addDays(cursor, 1);
    }
    if (openRun) {
      runs.push(openRun);
    }
  }

  let longestStreak = 0;
  for (const run of runs) {
    if (run.length > longestStreak) {
      longestStreak = run.length;
    }
  }

  // Most recent runs first.
  const history = [...runs].reverse();

  const freezesUsedThisMonth = freezesUsedInMonth(input.protections, monthKey(today));
  const freezesLeftThisMonth = Math.max(0, ACTIVITY_CONFIG.freezesPerMonth - freezesUsedThisMonth);

  const atRisk =
    currentStreak > 0 &&
    todayPoints < ACTIVITY_CONFIG.activeDayMinPoints &&
    !todayProtected &&
    localMinutes >= ACTIVITY_CONFIG.atRiskLocalHour * 60;

  return {
    today,
    todayPoints,
    todayProtected,
    currentStreak,
    longestStreak,
    atRisk,
    examModeActive,
    freezesUsedThisMonth,
    freezesLeftThisMonth,
    history,
  };
}

/**
 * Checks whether a manual freeze can be applied to `day` right now.
 * - Must be a past missed day (0 points)
 * - Not already frozen or covered by exam/vacation
 * - Within 24 real hours after `day` ended in the user's timezone
 * - Fewer than 2 freezes already used in `day`'s calendar month
 */
export function canApplyFreeze(input: {
  day: string;
  totalsByDay: Readonly<Record<string, number>>;
  protections: readonly StreakProtectionInput[];
  clock: Clock;
  timezone: string;
}): FreezeEligibility {
  if (!isValidDayString(input.day)) {
    return { ok: false, reason: "invalid_day" };
  }

  const nowMs = input.clock.now();
  const today = localDay(nowMs, input.timezone);
  if (input.day >= today) {
    return { ok: false, reason: "future_or_today" };
  }

  if ((input.totalsByDay[input.day] ?? 0) >= ACTIVITY_CONFIG.activeDayMinPoints) {
    return { ok: false, reason: "already_active" };
  }

  for (const p of input.protections) {
    if (p.kind === "freeze" && p.startDay === input.day) {
      return { ok: false, reason: "already_frozen" };
    }
  }

  if (getProtectionKindForDay(input.protections, input.day) !== null) {
    return { ok: false, reason: "already_protected" };
  }

  const { endMs } = dayBoundsUtc(input.day, input.timezone);
  const windowEndMs = endMs + ACTIVITY_CONFIG.freezeWindowHours * 3_600_000;
  if (nowMs < endMs || nowMs >= windowEndMs) {
    return { ok: false, reason: "window_expired" };
  }

  const used = freezesUsedInMonth(input.protections, monthKey(input.day));
  if (used >= ACTIVITY_CONFIG.freezesPerMonth) {
    return { ok: false, reason: "month_cap_reached" };
  }

  return { ok: true };
}

/**
 * Lists missed days currently inside the 24-hour freeze window and eligible for a freeze.
 */
export function getEligibleFreezeDays(input: {
  totalsByDay: Readonly<Record<string, number>>;
  protections: readonly StreakProtectionInput[];
  clock: Clock;
  timezone: string;
}): string[] {
  const today = localDay(input.clock.now(), input.timezone);
  const candidates = [addDays(today, -1), addDays(today, -2)];
  return candidates.filter((day) => canApplyFreeze({ ...input, day }).ok);
}
