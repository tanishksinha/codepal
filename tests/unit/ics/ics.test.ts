import { describe, expect, it } from "vitest";
import {
  buildContestIcs,
  buildContestsFeedIcs,
  buildGoogleCalendarUrl,
  buildPersonalFeedIcs,
} from "@/lib/ics";

const SAMPLE_CONTEST = {
  id: 2297,
  name: "Codeforces Round 1141 (Div. 2), Sponsored; Edition",
  startTime: "2026-12-15T14:35:00.000Z",
  durationSeconds: 7200,
};

describe("ICS builder and Google Calendar link", () => {
  it("builds a valid RFC 5545 single-contest .ics with stable UID and 1h + 10m alarms", () => {
    const ics = buildContestIcs(SAMPLE_CONTEST, new Date("2026-12-14T10:00:00.000Z"));
    expect(ics.includes("\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("UID:cf-2297@cockpit\r\n");
    expect(ics).toContain("DTSTART:20261215T143500Z\r\n");
    expect(ics).toContain("DTEND:20261215T163500Z\r\n");
    expect(ics).toContain("TRIGGER:-PT1H\r\n");
    expect(ics).toContain("TRIGGER:-PT10M\r\n");
    // Commas and semicolons escaped per RFC 5545
    expect(ics).toContain("\\,");
    expect(ics).toContain("\\;");
    // Every unfolded line <= 75 UTF-8 octets
    for (const line of ics.split("\r\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
  });

  it("builds a multi-event calendar feed with stable UIDs", () => {
    const feed = buildContestsFeedIcs(
      [
        SAMPLE_CONTEST,
        {
          id: 2298,
          name: "Codeforces Round 1142 (Div. 3)",
          startTime: "2026-12-22T14:35:00.000Z",
          durationSeconds: 8100,
        },
      ],
      new Date("2026-12-14T10:00:00.000Z"),
    );
    expect(feed).toContain("UID:cf-2297@cockpit\r\n");
    expect(feed).toContain("UID:cf-2298@cockpit\r\n");
    expect(feed).toContain("X-WR-CALNAME:");
  });

  it("builds a Google Calendar render link with UTC dates and Codeforces URL", () => {
    const url = new URL(buildGoogleCalendarUrl(SAMPLE_CONTEST));
    expect(url.origin).toBe("https://calendar.google.com");
    expect(url.pathname).toBe("/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("text")).toBe(SAMPLE_CONTEST.name);
    expect(url.searchParams.get("dates")).toBe("20261215T143500Z/20261215T163500Z");
    expect(url.searchParams.get("location")).toBe("https://codeforces.com/contests/2297");
  });

  it("includes hackathon deadlines in personal feed with stable UID and updates DTSTART on edit", () => {
    const deadlineId = "11111111-2222-3333-4444-555555555555";
    const feedBefore = buildPersonalFeedIcs({
      contests: [SAMPLE_CONTEST],
      deadlines: [
        {
          id: deadlineId,
          cardId: "card-1",
          cardTitle: "Smart India Hackathon",
          cardUrl: "https://unstop.com/hackathons/sih-2026",
          kind: "final",
          label: "Final submission",
          dueAt: "2026-12-20T18:00:00.000Z",
        },
      ],
      now: new Date("2026-12-14T10:00:00.000Z"),
    });

    expect(feedBefore).toContain("UID:cf-2297@cockpit\r\n");
    expect(feedBefore).toContain(`UID:hk-deadline-${deadlineId}@cockpit\r\n`);
    expect(feedBefore).toContain("DTSTART:20261220T180000Z\r\n");
    expect(feedBefore).toContain("TRIGGER:-PT24H\r\n");
    expect(feedBefore).toContain("TRIGGER:-PT6H\r\n");

    const feedAfter = buildPersonalFeedIcs({
      contests: [SAMPLE_CONTEST],
      deadlines: [
        {
          id: deadlineId,
          cardId: "card-1",
          cardTitle: "Smart India Hackathon",
          cardUrl: "https://unstop.com/hackathons/sih-2026",
          kind: "final",
          label: "Final submission",
          dueAt: "2026-12-22T20:30:00.000Z",
        },
      ],
      now: new Date("2026-12-14T10:05:00.000Z"),
    });

    expect(feedAfter).toContain(`UID:hk-deadline-${deadlineId}@cockpit\r\n`);
    expect(feedAfter).toContain("DTSTART:20261222T203000Z\r\n");
    expect(feedAfter).not.toContain("DTSTART:20261220T180000Z\r\n");

    for (const line of feedAfter.split("\r\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
  });
});
