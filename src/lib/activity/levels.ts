import { ACTIVITY_CONFIG, type ActivitySource, type HeatmapLevel } from "@/config/activity";

export interface ActivityEventInput {
  source: ActivitySource;
  day: string;
  points: number;
}

export interface DaySourceBreakdown {
  codeforces: number;
  github: number;
  manual: number;
}

export interface ActivityDaySummary {
  totalsByDay: Record<string, number>;
  bySourceByDay: Record<string, DaySourceBreakdown>;
}

/**
 * Maps daily total points to heatmap levels (SPEC section 8.5):
 * 0 -> 0, 1-2 -> 1, 3-5 -> 2, 6-9 -> 3, 10+ -> 4.
 */
export function heatmapLevel(totalPoints: number): HeatmapLevel {
  if (totalPoints >= ACTIVITY_CONFIG.levelThresholds.level4) return 4;
  if (totalPoints >= ACTIVITY_CONFIG.levelThresholds.level3) return 3;
  if (totalPoints >= ACTIVITY_CONFIG.levelThresholds.level2) return 2;
  if (totalPoints >= ACTIVITY_CONFIG.levelThresholds.level1) return 1;
  return 0;
}

export function summarizeActivityByDay(events: readonly ActivityEventInput[]): ActivityDaySummary {
  const totalsByDay: Record<string, number> = {};
  const bySourceByDay: Record<string, DaySourceBreakdown> = {};

  for (const ev of events) {
    if (ev.points <= 0) continue;
    totalsByDay[ev.day] = (totalsByDay[ev.day] ?? 0) + ev.points;
    let breakdown = bySourceByDay[ev.day];
    if (!breakdown) {
      breakdown = { codeforces: 0, github: 0, manual: 0 };
      bySourceByDay[ev.day] = breakdown;
    }
    breakdown[ev.source] += ev.points;
  }

  return { totalsByDay, bySourceByDay };
}
