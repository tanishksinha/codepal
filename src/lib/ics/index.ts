import { BRAND } from "@/config/brand";

export interface IcsContest {
  id: number;
  name: string;
  startTime: string;
  durationSeconds: number;
}

export interface IcsDeadline {
  id: string;
  cardId: string;
  cardTitle: string;
  cardUrl: string | null;
  kind: string;
  label: string;
  dueAt: string;
}

function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    "T" +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z"
  );
}

function escapeIcsText(input: string): string {
  return input
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** RFC 5545 section 3.1: fold lines to at most 75 UTF-8 octets using CRLF + single space. */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;

  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > limit) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
      limit = 74; // Reserve 1 byte for leading space on continuation lines.
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks.join("\r\n ");
}

function buildVEventLines(contest: IcsContest, dtstamp: string, includeAlarms: boolean): string[] {
  const start = new Date(contest.startTime);
  const end = new Date(start.getTime() + contest.durationSeconds * 1000);
  const url = `https://codeforces.com/contests/${String(contest.id)}`;

  const lines = [
    "BEGIN:VEVENT",
    `UID:cf-${String(contest.id)}@cockpit`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(contest.name)}`,
    `DESCRIPTION:${escapeIcsText(`Codeforces contest: ${url}`)}`,
    `URL:${url}`,
    `LOCATION:${escapeIcsText(url)}`,
  ];

  if (includeAlarms) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(`${contest.name} starts in 1 hour`)}`,
      "TRIGGER:-PT1H",
      "END:VALARM",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(`${contest.name} starts in 10 minutes`)}`,
      "TRIGGER:-PT10M",
      "END:VALARM",
    );
  }

  lines.push("END:VEVENT");
  return lines;
}

export function buildContestIcs(contest: IcsContest, now: Date = new Date()): string {
  const dtstamp = formatIcsUtc(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${BRAND.name}//Contest Radar//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...buildVEventLines(contest, dtstamp, true),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

function buildDeadlineVEventLines(deadline: IcsDeadline, dtstamp: string): string[] {
  const start = new Date(deadline.dueAt);
  const end = new Date(start.getTime() + 30 * 60_000);
  const summary = `[${deadline.cardTitle}] ${deadline.label}`;
  const descriptionParts = [`Hackathon deadline (${deadline.kind}): ${deadline.label}`];
  if (deadline.cardUrl) {
    descriptionParts.push(deadline.cardUrl);
  }

  const lines = [
    "BEGIN:VEVENT",
    `UID:hk-deadline-${deadline.id}@cockpit`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join("\n"))}`,
  ];

  if (deadline.cardUrl) {
    lines.push(`URL:${deadline.cardUrl}`);
    lines.push(`LOCATION:${escapeIcsText(deadline.cardUrl)}`);
  }

  lines.push(
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`${summary} due in 24 hours`)}`,
    "TRIGGER:-PT24H",
    "END:VALARM",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`${summary} due in 6 hours`)}`,
    "TRIGGER:-PT6H",
    "END:VALARM",
    "END:VEVENT",
  );

  return lines;
}

export function buildPersonalFeedIcs(input: {
  contests: readonly IcsContest[];
  deadlines: readonly IcsDeadline[];
  now?: Date;
}): string {
  const dtstamp = formatIcsUtc(input.now ?? new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${BRAND.name}//Personal Calendar Feed//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`${BRAND.name} Schedule`)}`,
  ];

  for (const contest of input.contests) {
    lines.push(...buildVEventLines(contest, dtstamp, true));
  }

  for (const deadline of input.deadlines) {
    lines.push(...buildDeadlineVEventLines(deadline, dtstamp));
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

export function buildContestsFeedIcs(
  contests: readonly IcsContest[],
  now: Date = new Date(),
): string {
  return buildPersonalFeedIcs({ contests, deadlines: [], now });
}

export function buildGoogleCalendarUrl(contest: IcsContest): string {
  const start = new Date(contest.startTime);
  const end = new Date(start.getTime() + contest.durationSeconds * 1000);
  const cfUrl = `https://codeforces.com/contests/${String(contest.id)}`;
  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("action", "TEMPLATE");
  url.searchParams.set("text", contest.name);
  url.searchParams.set("dates", `${formatIcsUtc(start)}/${formatIcsUtc(end)}`);
  url.searchParams.set("details", `Codeforces contest: ${cfUrl}`);
  url.searchParams.set("location", cfUrl);
  return url.toString();
}
