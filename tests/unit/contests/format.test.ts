import { describe, expect, it } from "vitest";
import {
  formatCountdown,
  formatDuration,
  formatLocalStartTime,
  formatSyncedAgo,
  getCfRankDisplay,
  getContestUrgency,
  getVerdictChip,
} from "@/lib/contests/format";

describe("contest & UI formatting helpers", () => {
  it("formats countdowns and urgency thresholds accurately", () => {
    expect(formatCountdown(0)).toBe("00:00:00");
    expect(formatCountdown(3_661_000)).toBe("01:01:01");
    expect(formatCountdown(2 * 86_400_000 + 3 * 3_600_000 + 5 * 60_000)).toBe("2d 03h 05m");

    expect(getContestUrgency(48 * 3_600_000)).toBe("normal");
    expect(getContestUrgency(12 * 3_600_000)).toBe("soon");
    expect(getContestUrgency(2 * 3_600_000)).toBe("imminent");
    expect(getContestUrgency(-5000)).toBe("live");
  });

  it("formats durations, local start times with timezone label, and relative sync time", () => {
    expect(formatDuration(7200)).toBe("2h");
    expect(formatDuration(8100)).toBe("2h 15m");
    expect(formatDuration(2700)).toBe("45m");

    const formatted = formatLocalStartTime("2026-12-15T14:35:00.000Z", "Asia/Kolkata");
    expect(formatted).toContain("20:05");
    expect(formatted).toMatch(/IST|GMT\+5:30/);

    const now = new Date("2026-12-14T12:00:00.000Z");
    expect(formatSyncedAgo(null, now)).toBe("never synced");
    expect(formatSyncedAgo("2026-12-14T11:59:45.000Z", now)).toBe("synced just now");
    expect(formatSyncedAgo("2026-12-14T11:57:00.000Z", now)).toBe("synced 3 min ago");
    expect(formatSyncedAgo("2026-12-14T10:00:00.000Z", now)).toBe("synced 2 h ago");
  });

  it("maps verdicts and Codeforces ranks to token classes and text labels", () => {
    expect(getVerdictChip("WRONG_ANSWER")).toMatchObject({ label: "WA", tone: "danger" });
    expect(getVerdictChip("TIME_LIMIT_EXCEEDED")).toMatchObject({ label: "TLE", tone: "warning" });
    expect(getVerdictChip("MEMORY_LIMIT_EXCEEDED")).toMatchObject({
      label: "MLE",
      tone: "warning",
    });
    expect(getVerdictChip("RUNTIME_ERROR")).toMatchObject({ label: "RE", tone: "danger" });
    expect(getVerdictChip(null)).toMatchObject({ label: "skipped", tone: "muted" });

    expect(getCfRankDisplay("expert")).toEqual({
      label: "expert",
      tokenClass: "text-rank-expert",
    });
    expect(getCfRankDisplay("legendary grandmaster")).toEqual({
      label: "legendary grandmaster",
      tokenClass: "text-rank-grandmaster",
    });
    expect(getCfRankDisplay(null)).toEqual({
      label: "unrated",
      tokenClass: "text-rank-newbie",
    });
  });
});
