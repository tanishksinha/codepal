import { describe, expect, it } from "vitest";
import {
  decideDispatch,
  formatOffsetLabel,
  isInQuietHours,
  nextChannelState,
  planContestReminders,
  planDeadlineReminders,
  planRetryAfterFailure,
  planStreakNudge,
  planUpsolveNudge,
  renderContestReminder,
  type ReminderChannelInfo,
  type ReminderContestInfo,
  type ReminderDeadlineInfo,
  type ReminderPrefsInfo,
} from "@/lib/reminders";

const USER_ID = "user-1111";

const verifiedDiscord: ReminderChannelInfo = {
  id: "ch-discord",
  type: "discord",
  enabled: true,
  verifiedAt: "2026-12-10T00:00:00.000Z",
};

const verifiedTelegram: ReminderChannelInfo = {
  id: "ch-telegram",
  type: "telegram",
  enabled: true,
  verifiedAt: "2026-12-10T00:00:00.000Z",
};

const unverifiedEmail: ReminderChannelInfo = {
  id: "ch-email-unverified",
  type: "email",
  enabled: true,
  verifiedAt: null,
};

const disabledPush: ReminderChannelInfo = {
  id: "ch-push-disabled",
  type: "webpush",
  enabled: false,
  verifiedAt: "2026-12-10T00:00:00.000Z",
};

const defaultPrefs: ReminderPrefsInfo = {
  contestRemindersEnabled: true,
  contestMinutesBefore: [1440, 60, 10],
  dailyNudgeTime: null,
  quietStart: null,
  quietEnd: null,
};

describe("isInQuietHours", () => {
  it("returns false when quiet hours are unset or zero-length", () => {
    const t = new Date("2026-12-15T18:30:00.000Z"); // 00:00 IST
    expect(isInQuietHours(t, null, null, "Asia/Kolkata")).toBe(false);
    expect(isInQuietHours(t, "23:00", "23:00", "Asia/Kolkata")).toBe(false);
  });

  it("handles same-day quiet windows", () => {
    // 2026-12-15T09:00:00Z = 14:30 IST
    const inside = new Date("2026-12-15T09:00:00.000Z");
    const outside = new Date("2026-12-15T12:00:00.000Z"); // 17:30 IST
    expect(isInQuietHours(inside, "13:00", "16:00", "Asia/Kolkata")).toBe(true);
    expect(isInQuietHours(outside, "13:00", "16:00", "Asia/Kolkata")).toBe(false);
  });

  it("handles midnight-wrapping quiet windows in Asia/Kolkata and across DST in America/New_York", () => {
    // 23:00 - 07:00 IST
    const lateIst = new Date("2026-12-15T18:00:00.000Z"); // 23:30 IST
    const earlyIst = new Date("2026-12-16T01:00:00.000Z"); // 06:30 IST
    const morningIst = new Date("2026-12-16T02:00:00.000Z"); // 07:30 IST
    expect(isInQuietHours(lateIst, "23:00:00", "07:00:00", "Asia/Kolkata")).toBe(true);
    expect(isInQuietHours(earlyIst, "23:00:00", "07:00:00", "Asia/Kolkata")).toBe(true);
    expect(isInQuietHours(morningIst, "23:00:00", "07:00:00", "Asia/Kolkata")).toBe(false);

    // DST check: America/New_York in winter (EST, UTC-5) vs summer (EDT, UTC-4)
    // 04:30 UTC -> 23:30 EST in Jan (inside 23:00-07:00), 00:30 EDT in Jul (also inside)
    // 11:30 UTC -> 06:30 EST in Jan (inside), 07:30 EDT in Jul (outside!)
    const winterInstant = new Date("2026-01-15T11:30:00.000Z");
    const summerInstant = new Date("2026-07-15T11:30:00.000Z");
    expect(isInQuietHours(winterInstant, "23:00", "07:00", "America/New_York")).toBe(true);
    expect(isInQuietHours(summerInstant, "23:00", "07:00", "America/New_York")).toBe(false);
  });
});

describe("renderContestReminder", () => {
  it("formats short plain contest reminder with local time, IST label, and registration link", () => {
    const contest: ReminderContestInfo = {
      id: 999,
      name: "Codeforces Round 999 (Div. 2)",
      phase: "BEFORE",
      startTime: "2026-12-16T14:35:00.000Z", // 20:05 IST
    };

    const msg = renderContestReminder({
      contest,
      minutesBefore: 60,
      timezone: "Asia/Kolkata",
    });

    expect(formatOffsetLabel(1440)).toBe("24 h");
    expect(formatOffsetLabel(60)).toBe("1 h");
    expect(formatOffsetLabel(10)).toBe("10 min");
    expect(msg.body).toBe(
      "Codeforces Round 999 (Div. 2) starts in 1 h (20:05 IST). Register: https://codeforces.com/contestRegistration/999",
    );
    expect(msg.url).toBe("https://codeforces.com/contestRegistration/999");
  });
});

describe("planContestReminders", () => {
  const now = new Date("2026-12-15T14:00:00.000Z");
  const contests: ReminderContestInfo[] = [
    {
      id: 2301,
      name: "Codeforces Round 1001 (Div. 2)",
      phase: "BEFORE",
      startTime: "2026-12-15T16:00:00.000Z", // 2 h from now
    },
    {
      id: 2302,
      name: "Codeforces Round 1002 (Div. 1)",
      phase: "BEFORE",
      startTime: "2026-12-18T14:00:00.000Z", // 72 h from now (outside 26h horizon)
    },
    {
      id: 2303,
      name: "Finished Round",
      phase: "FINISHED",
      startTime: "2026-12-14T14:00:00.000Z",
    },
  ];

  it("plans deterministic dedupe keys for verified enabled channels and skips past/far/muted contests", () => {
    const planned = planContestReminders({
      userId: USER_ID,
      contests,
      prefs: defaultPrefs,
      channels: [verifiedDiscord, verifiedTelegram, unverifiedEmail, disabledPush],
      contestOverrides: new Map(),
      now,
      timezone: "Asia/Kolkata",
    });

    // Contest 2301 is 2h away: 1440m offset was 22h ago (skipped); 60m & 10m offsets are within horizon.
    // 2 verified enabled channels * 2 offsets = 4 rows.
    expect(planned).toHaveLength(4);
    expect(planned.map((r) => r.dedupeKey).sort()).toEqual([
      `contest:2301:10:${USER_ID}:ch-discord`,
      `contest:2301:10:${USER_ID}:ch-telegram`,
      `contest:2301:60:${USER_ID}:ch-discord`,
      `contest:2301:60:${USER_ID}:ch-telegram`,
    ]);

    // Running twice yields identical dedupe keys (idempotent)
    const secondRun = planContestReminders({
      userId: USER_ID,
      contests,
      prefs: defaultPrefs,
      channels: [verifiedDiscord, verifiedTelegram, unverifiedEmail, disabledPush],
      contestOverrides: new Map(),
      now,
      timezone: "Asia/Kolkata",
    });
    expect(secondRun).toEqual(planned);
  });

  it("respects master contestRemindersEnabled=false and per-contest mute overrides", () => {
    const masterOff = planContestReminders({
      userId: USER_ID,
      contests,
      prefs: { ...defaultPrefs, contestRemindersEnabled: false },
      channels: [verifiedDiscord],
      contestOverrides: new Map([[2301, true]]),
      now,
      timezone: "Asia/Kolkata",
    });
    expect(masterOff).toEqual([]);

    const muted = planContestReminders({
      userId: USER_ID,
      contests,
      prefs: defaultPrefs,
      channels: [verifiedDiscord],
      contestOverrides: new Map([[2301, false]]),
      now,
      timezone: "Asia/Kolkata",
    });
    expect(muted).toEqual([]);
  });

  it("skips reminders whose sendAt falls inside quiet hours rather than deferring", () => {
    // Contest 2301 starts at 16:00Z = 21:30 IST.
    // 60m before = 20:30 IST (outside 21:00-07:00), 10m before = 21:20 IST (inside 21:00-07:00 -> skipped!)
    const planned = planContestReminders({
      userId: USER_ID,
      contests,
      prefs: { ...defaultPrefs, quietStart: "21:00", quietEnd: "07:00" },
      channels: [verifiedDiscord],
      contestOverrides: new Map(),
      now,
      timezone: "Asia/Kolkata",
    });

    expect(planned).toHaveLength(1);
    expect(planned[0]?.dedupeKey).toBe(`contest:2301:60:${USER_ID}:ch-discord`);
  });
});

describe("planUpsolveNudge", () => {
  it("skips when queue is empty or nudge time is unset", () => {
    const now = new Date("2026-12-15T14:35:00.000Z"); // 20:05 IST
    expect(
      planUpsolveNudge({
        userId: USER_ID,
        pendingUpsolveCount: 0,
        prefs: { ...defaultPrefs, dailyNudgeTime: "20:00" },
        channels: [verifiedDiscord],
        now,
        timezone: "Asia/Kolkata",
        siteUrl: "https://cockpit.example",
      }),
    ).toEqual([]);

    expect(
      planUpsolveNudge({
        userId: USER_ID,
        pendingUpsolveCount: 3,
        prefs: { ...defaultPrefs, dailyNudgeTime: null },
        channels: [verifiedDiscord],
        now,
        timezone: "Asia/Kolkata",
        siteUrl: "https://cockpit.example",
      }),
    ).toEqual([]);
  });

  it("creates one nudge per local day per channel when queue is non-empty and time is reached", () => {
    const now = new Date("2026-12-15T14:35:00.000Z"); // 20:05 IST
    const planned = planUpsolveNudge({
      userId: USER_ID,
      pendingUpsolveCount: 4,
      prefs: { ...defaultPrefs, dailyNudgeTime: "20:00:00" },
      channels: [verifiedDiscord, verifiedTelegram],
      now,
      timezone: "Asia/Kolkata",
      siteUrl: "https://cockpit.example",
    });

    expect(planned).toHaveLength(2);
    expect(planned[0]?.dedupeKey).toBe(`upsolve-nudge:2026-12-15:${USER_ID}:ch-discord`);
    expect(planned[0]?.payload.body).toContain("4 pending problems");
    expect(planned[0]?.payload.url).toBe("https://cockpit.example/upsolve");
  });
});

describe("decideDispatch, planRetryAfterFailure, and nextChannelState", () => {
  const now = new Date("2026-12-15T15:00:00.000Z");

  it("drops contest reminders more than 5 minutes late (including 10 minutes late) and sends within 5 minutes", () => {
    const fourMinLate = new Date(now.getTime() - 4 * 60_000);
    const fiveMinExact = new Date(now.getTime() - 5 * 60_000);
    const sixMinLate = new Date(now.getTime() - 6 * 60_000);
    const tenMinLate = new Date(now.getTime() - 10 * 60_000);

    expect(decideDispatch({ kind: "contest", sendAt: fourMinLate, attempts: 0 }, now)).toEqual({
      action: "send",
    });
    expect(decideDispatch({ kind: "contest", sendAt: fiveMinExact, attempts: 0 }, now)).toEqual({
      action: "send",
    });
    expect(decideDispatch({ kind: "contest", sendAt: sixMinLate, attempts: 0 }, now)).toEqual({
      action: "drop",
      reason: "stale_contest_reminder",
    });
    expect(decideDispatch({ kind: "contest", sendAt: tenMinLate, attempts: 0 }, now)).toEqual({
      action: "drop",
      reason: "stale_contest_reminder",
    });
  });

  it("drops upsolve nudges more than 60 minutes late", () => {
    const thirtyMinLate = new Date(now.getTime() - 30 * 60_000);
    const seventyMinLate = new Date(now.getTime() - 70 * 60_000);

    expect(
      decideDispatch({ kind: "upsolve_nudge", sendAt: thirtyMinLate, attempts: 0 }, now),
    ).toEqual({ action: "send" });
    expect(
      decideDispatch({ kind: "upsolve_nudge", sendAt: seventyMinLate, attempts: 0 }, now),
    ).toEqual({ action: "drop", reason: "stale_upsolve_nudge" });
  });

  it("applies exponential backoff (30s, 60s, 120s, 240s) and marks failed on attempt 5 or non-retryable error", () => {
    const r1 = planRetryAfterFailure(1, true, undefined, now);
    const r2 = planRetryAfterFailure(2, true, undefined, now);
    const r3 = planRetryAfterFailure(3, true, undefined, now);
    const r4 = planRetryAfterFailure(4, true, undefined, now);
    const r5 = planRetryAfterFailure(5, true, undefined, now);
    const nonRetryable = planRetryAfterFailure(1, false, undefined, now);
    const withRetryAfter = planRetryAfterFailure(1, true, 90_000, now);

    expect(r1).toEqual({ status: "pending", nextAttemptAt: new Date(now.getTime() + 30_000) });
    expect(r2).toEqual({ status: "pending", nextAttemptAt: new Date(now.getTime() + 60_000) });
    expect(r3).toEqual({ status: "pending", nextAttemptAt: new Date(now.getTime() + 120_000) });
    expect(r4).toEqual({ status: "pending", nextAttemptAt: new Date(now.getTime() + 240_000) });
    expect(r5).toEqual({ status: "failed", nextAttemptAt: null });
    expect(nonRetryable).toEqual({ status: "failed", nextAttemptAt: null });
    expect(withRetryAfter).toEqual({
      status: "pending",
      nextAttemptAt: new Date(now.getTime() + 90_000),
    });
  });

  it("resets failure count on success, disables channel after 3 consecutive failures, and disables immediately on permanentGone", () => {
    expect(nextChannelState(2, { ok: true })).toEqual({
      failureCount: 0,
      enabled: true,
      disabledReason: null,
    });

    const f1 = nextChannelState(0, { ok: false, error: "502 Bad Gateway" });
    expect(f1).toEqual({ failureCount: 1, enabled: true, disabledReason: null });

    const f2 = nextChannelState(f1.failureCount, { ok: false, error: "502 Bad Gateway" });
    expect(f2).toEqual({ failureCount: 2, enabled: true, disabledReason: null });

    const f3 = nextChannelState(f2.failureCount, { ok: false, error: "502 Bad Gateway" });
    expect(f3.failureCount).toBe(3);
    expect(f3.enabled).toBe(false);
    expect(f3.disabledReason).toContain("3 consecutive");

    const gone = nextChannelState(0, {
      ok: false,
      error: "Push subscription expired (410)",
      permanentGone: true,
    });
    expect(gone.enabled).toBe(false);
    expect(gone.disabledReason).toContain("410");
  });

  it("plans hackathon deadline reminders at 72h, 24h, 6h with deterministic dedupe keys and updates cleanly on edit", () => {
    const channels: ReminderChannelInfo[] = [
      { id: "ch-tg", type: "telegram", enabled: true, verifiedAt: "2026-12-01T00:00:00Z" },
    ];
    const prefs: ReminderPrefsInfo = {
      contestRemindersEnabled: true,
      contestMinutesBefore: [1440, 60, 10],
      deadlineRemindersEnabled: true,
      deadlineHoursBefore: [72, 24, 6],
      dailyNudgeTime: null,
      quietStart: null,
      quietEnd: null,
    };
    const deadlines: ReminderDeadlineInfo[] = [
      {
        id: "dl-1",
        cardId: "card-1",
        cardTitle: "Smart India Hackathon",
        cardUrl: "https://unstop.com/hackathons/sih-2026",
        label: "Final submission",
        dueAt: "2026-12-18T18:00:00.000Z",
        done: false,
      },
      {
        id: "dl-done",
        cardId: "card-1",
        cardTitle: "Smart India Hackathon",
        cardUrl: "https://unstop.com/hackathons/sih-2026",
        label: "Idea PPT",
        dueAt: "2026-12-16T18:00:00.000Z",
        done: true,
      },
    ];

    const run1 = planDeadlineReminders({
      userId: "user-1",
      deadlines,
      prefs,
      channels,
      now,
      timezone: "Asia/Kolkata",
      siteUrl: "https://cockpit.example.com",
    });

    // Only dl-1 is open, and all 3 offsets (72h, 24h, 6h) fall within the planning horizon
    expect(run1).toHaveLength(3);
    expect(run1.map((r) => r.kind)).toEqual(["deadline", "deadline", "deadline"]);
    expect(run1[0]?.payload.body).toContain("Smart India Hackathon");
    expect(run1[0]?.payload.body).toContain("Final submission");

    // Re-running yields identical dedupe keys (zero duplicates)
    const run2 = planDeadlineReminders({
      userId: "user-1",
      deadlines,
      prefs,
      channels,
      now,
      timezone: "Asia/Kolkata",
      siteUrl: "https://cockpit.example.com",
    });
    expect(run2.map((r) => r.dedupeKey)).toEqual(run1.map((r) => r.dedupeKey));

    // Changing dueAt produces updated sendAt & fresh dedupe keys so old pending rows are replaced
    const firstDeadline = deadlines[0];
    const firstPlanned = run1[0];
    if (!firstDeadline || !firstPlanned) throw new Error("Expected planned deadline reminder");

    const moved = planDeadlineReminders({
      userId: "user-1",
      deadlines: [
        {
          ...firstDeadline,
          dueAt: "2026-12-19T18:00:00.000Z",
        },
      ],
      prefs,
      channels,
      now,
      timezone: "Asia/Kolkata",
      siteUrl: "https://cockpit.example.com",
    });
    expect(moved).toHaveLength(3);
    expect(moved[0]?.dedupeKey).not.toBe(firstPlanned.dedupeKey);
    expect(moved[0]?.sendAt.getTime()).toBe(firstPlanned.sendAt.getTime() + 86_400_000);
  });

  it("drops deadline reminders more than 30 minutes late", () => {
    const tenMinLate = new Date(now.getTime() - 10 * 60_000);
    const fortyMinLate = new Date(now.getTime() - 40 * 60_000);

    expect(decideDispatch({ kind: "deadline", sendAt: tenMinLate, attempts: 0 }, now)).toEqual({
      action: "send",
    });
    expect(decideDispatch({ kind: "deadline", sendAt: fortyMinLate, attempts: 0 }, now)).toEqual({
      action: "drop",
      reason: "stale_deadline_reminder",
    });
  });

  it("plans streak-at-risk nudge only when today has 0 points, is unprotected, and outside quiet hours", () => {
    // 2026-12-15 20:05 IST = 14:35 UTC
    const eveningIst = new Date("2026-12-15T14:35:00.000Z");
    const prefs: ReminderPrefsInfo = {
      contestRemindersEnabled: true,
      contestMinutesBefore: [60],
      dailyNudgeTime: null,
      streakNudgeTime: "20:00",
      quietStart: "23:00",
      quietEnd: "07:00",
    };

    const planned = planStreakNudge({
      userId: USER_ID,
      todayPoints: 0,
      todayProtected: false,
      currentStreak: 5,
      prefs,
      channels: [verifiedDiscord],
      now: eveningIst,
      timezone: "Asia/Kolkata",
      siteUrl: "https://cockpit.example.com",
    });

    expect(planned).toHaveLength(1);
    expect(planned[0]?.kind).toBe("streak_nudge");
    expect(planned[0]?.dedupeKey).toBe(`streak:2026-12-15:${USER_ID}:${verifiedDiscord.id}`);
    expect(planned[0]?.payload.body).toContain("5-day streak");
    expect(planned[0]?.payload.url).toBe("https://cockpit.example.com/activity");

    // Skipped once any points are earned today
    expect(
      planStreakNudge({
        userId: USER_ID,
        todayPoints: 1,
        todayProtected: false,
        currentStreak: 6,
        prefs,
        channels: [verifiedDiscord],
        now: eveningIst,
        timezone: "Asia/Kolkata",
        siteUrl: "https://cockpit.example.com",
      }),
    ).toEqual([]);

    // Skipped when today is protected (exam/vacation)
    expect(
      planStreakNudge({
        userId: USER_ID,
        todayPoints: 0,
        todayProtected: true,
        currentStreak: 5,
        prefs,
        channels: [verifiedDiscord],
        now: eveningIst,
        timezone: "Asia/Kolkata",
        siteUrl: "https://cockpit.example.com",
      }),
    ).toEqual([]);

    // Skipped during quiet hours
    expect(
      planStreakNudge({
        userId: USER_ID,
        todayPoints: 0,
        todayProtected: false,
        currentStreak: 5,
        prefs: { ...prefs, streakNudgeTime: "23:15" },
        channels: [verifiedDiscord],
        now: new Date("2026-12-15T17:50:00.000Z"), // 23:20 IST
        timezone: "Asia/Kolkata",
        siteUrl: "https://cockpit.example.com",
      }),
    ).toEqual([]);

    // Drops stale streak nudges more than 60 min late
    expect(
      decideDispatch(
        { kind: "streak_nudge", sendAt: new Date(now.getTime() - 75 * 60_000), attempts: 0 },
        now,
      ),
    ).toEqual({ action: "drop", reason: "stale_streak_nudge" });
  });
});
