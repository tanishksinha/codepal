import type { HeatmapLevel, ProtectionKind } from "@/config/activity";
import { addDays, dayOfWeek } from "./day";
import { heatmapLevel, type ActivityDaySummary, type DaySourceBreakdown } from "./levels";
import { getProtectionKindForDay, type StreakProtectionInput } from "./streak";

export interface HeatmapCell {
  day: string;
  inRange: boolean;
  total: number;
  level: HeatmapLevel;
  bySource: DaySourceBreakdown;
  protectionKind: ProtectionKind | null;
  isToday: boolean;
  isFuture: boolean;
}

export interface HeatmapWeekColumn {
  /** Sunday YYYY-MM-DD starting this column. */
  startDay: string;
  /** Optional month label (e.g. "Dec") shown above the first column containing the 1st of a month. */
  monthLabel: string | null;
  days: HeatmapCell[];
}

export interface HeatmapGrid {
  startDay: string;
  endDay: string;
  weeks: HeatmapWeekColumn[];
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const EMPTY_BREAKDOWN: DaySourceBreakdown = { codeforces: 0, github: 0, manual: 0 };

function makeCell(input: {
  day: string;
  inRange: boolean;
  today: string;
  summary: ActivityDaySummary;
  protections: readonly StreakProtectionInput[];
}): HeatmapCell {
  const total = input.inRange ? (input.summary.totalsByDay[input.day] ?? 0) : 0;
  const bySource = input.inRange
    ? (input.summary.bySourceByDay[input.day] ?? EMPTY_BREAKDOWN)
    : EMPTY_BREAKDOWN;
  const protectionKind = input.inRange
    ? getProtectionKindForDay(input.protections, input.day)
    : null;
  return {
    day: input.day,
    inRange: input.inRange,
    total,
    level: heatmapLevel(total),
    bySource: { ...bySource },
    protectionKind,
    isToday: input.day === input.today,
    isFuture: input.day > input.today,
  };
}

function buildColumns(input: {
  gridStartSunday: string;
  weekCount: number;
  rangeStart: string;
  rangeEnd: string;
  today: string;
  summary: ActivityDaySummary;
  protections: readonly StreakProtectionInput[];
}): HeatmapGrid {
  const weeks: HeatmapWeekColumn[] = [];
  let lastLabeledMonth = "";

  for (let w = 0; w < input.weekCount; w += 1) {
    const startDay = addDays(input.gridStartSunday, w * 7);
    const days: HeatmapCell[] = [];
    let monthLabel: string | null = null;

    for (let d = 0; d < 7; d += 1) {
      const day = addDays(startDay, d);
      const inRange = day >= input.rangeStart && day <= input.rangeEnd;
      days.push(
        makeCell({
          day,
          inRange,
          today: input.today,
          summary: input.summary,
          protections: input.protections,
        }),
      );

      if (inRange && monthLabel === null) {
        const ym = day.slice(0, 7);
        const isFirstOfMonth = day.endsWith("-01");
        if ((w === 0 && d === 0) || (isFirstOfMonth && ym !== lastLabeledMonth)) {
          const monthIdx = Number.parseInt(day.slice(5, 7), 10) - 1;
          monthLabel = MONTH_NAMES[monthIdx] ?? null;
          lastLabeledMonth = ym;
        }
      }
    }

    // For the first week, label the first in-range day's month if Sunday wasn't in range.
    if (w === 0 && monthLabel === null) {
      const firstInRange = days.find((c) => c.inRange);
      if (firstInRange) {
        const monthIdx = Number.parseInt(firstInRange.day.slice(5, 7), 10) - 1;
        monthLabel = MONTH_NAMES[monthIdx] ?? null;
        lastLabeledMonth = firstInRange.day.slice(0, 7);
      }
    }

    weeks.push({ startDay, monthLabel, days });
  }

  // Avoid adjacent month labels colliding when week 0 only has a few days before month 2.
  if (weeks.length >= 2 && weeks[0]?.monthLabel && weeks[1]?.monthLabel) {
    weeks[0].monthLabel = null;
  }

  return {
    startDay: input.rangeStart,
    endDay: input.rangeEnd,
    weeks,
  };
}

/**
 * Builds a trailing Sunday-to-Saturday heatmap of exact `weeks` columns
 * ending on the week containing `today` (26 weeks for /today, 53 for rolling year).
 */
export function buildTrailingWeeksGrid(input: {
  weeks: number;
  today: string;
  summary: ActivityDaySummary;
  protections: readonly StreakProtectionInput[];
}): HeatmapGrid {
  const todayDow = dayOfWeek(input.today);
  const currentWeekSunday = addDays(input.today, -todayDow);
  const gridStartSunday = addDays(currentWeekSunday, -(input.weeks - 1) * 7);

  return buildColumns({
    gridStartSunday,
    weekCount: input.weeks,
    rangeStart: gridStartSunday,
    rangeEnd: input.today,
    today: input.today,
    summary: input.summary,
    protections: input.protections,
  });
}

/**
 * Builds a full calendar year grid (YYYY-01-01 through YYYY-12-31), leap-year aware.
 */
export function buildYearHeatmapGrid(input: {
  year: number;
  today: string;
  summary: ActivityDaySummary;
  protections: readonly StreakProtectionInput[];
}): HeatmapGrid {
  const yearStr = String(input.year).padStart(4, "0");
  const rangeStart = `${yearStr}-01-01`;
  const rangeEnd = `${yearStr}-12-31`;

  const startDow = dayOfWeek(rangeStart);
  const gridStartSunday = addDays(rangeStart, -startDow);

  const endDow = dayOfWeek(rangeEnd);
  const gridEndSaturday = addDays(rangeEnd, 6 - endDow);

  // Compute exact column count (53 normally, 54 only on leap years starting Saturday).
  let weekCount = 0;
  let cursor = gridStartSunday;
  while (cursor <= gridEndSaturday) {
    weekCount += 1;
    cursor = addDays(cursor, 7);
  }

  return buildColumns({
    gridStartSunday,
    weekCount,
    rangeStart,
    rangeEnd,
    today: input.today,
    summary: input.summary,
    protections: input.protections,
  });
}
