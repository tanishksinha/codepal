const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const dayFormatterCache = new Map<string, Intl.DateTimeFormat>();
const clockFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getDayFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = dayFormatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormatterCache.set(timezone, fmt);
  }
  return fmt;
}

function getClockFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = clockFormatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    clockFormatterCache.set(timezone, fmt);
  }
  return fmt;
}

function toEpochMs(instant: Date | number): number {
  return typeof instant === "number" ? instant : instant.getTime();
}

/**
 * Formats an instant as YYYY-MM-DD in the given IANA timezone.
 */
export function localDay(instant: Date | number, timezone: string): string {
  const parts = getDayFormatter(timezone).formatToParts(new Date(toEpochMs(instant)));
  let year = "";
  let month = "";
  let day = "";
  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
  }
  return `${year}-${month}-${day}`;
}

/**
 * Minutes elapsed since local midnight (0..1439) in the given IANA timezone.
 */
export function localClockMinutes(instant: Date | number, timezone: string): number {
  const parts = getClockFormatter(timezone).formatToParts(new Date(toEpochMs(instant)));
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === "hour") hour = Number.parseInt(part.value, 10);
    else if (part.type === "minute") minute = Number.parseInt(part.value, 10);
  }
  // Some Intl engines emit hour "24" for 00:xx with hour12: false.
  const normalizedHour = hour === 24 ? 0 : hour;
  return normalizedHour * 60 + minute;
}

export function parseDayParts(day: string): { year: number; month: number; date: number } | null {
  const match = DAY_RE.exec(day);
  if (!match) return null;
  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const date = Number.parseInt(match[3] ?? "", 10);
  const check = new Date(Date.UTC(year, month - 1, date));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== date
  ) {
    return null;
  }
  return { year, month, date };
}

export function isValidDayString(day: string): boolean {
  return parseDayParts(day) !== null;
}

export function formatDayUtc(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Pure Gregorian calendar day arithmetic (leap-year aware).
 */
export function addDays(day: string, delta: number): string {
  const parts = parseDayParts(day);
  if (!parts) {
    throw new Error(`Invalid day string: ${day}`);
  }
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.date + delta));
  return formatDayUtc(dt);
}

/**
 * Signed difference in calendar days (toDay - fromDay).
 */
export function diffDays(fromDay: string, toDay: string): number {
  const a = parseDayParts(fromDay);
  const b = parseDayParts(toDay);
  if (!a || !b) {
    throw new Error(`Invalid day string: ${fromDay} or ${toDay}`);
  }
  const msA = Date.UTC(a.year, a.month - 1, a.date);
  const msB = Date.UTC(b.year, b.month - 1, b.date);
  return Math.round((msB - msA) / 86_400_000);
}

/**
 * Day of week: 0 = Sunday .. 6 = Saturday.
 */
export function dayOfWeek(day: string): number {
  const parts = parseDayParts(day);
  if (!parts) {
    throw new Error(`Invalid day string: ${day}`);
  }
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.date)).getUTCDay();
}

export function monthKey(day: string): string {
  return day.slice(0, 7);
}

/**
 * Finds the exact UTC epoch millisecond when `day` begins in `timezone`.
 * Uses binary search over minute/second boundaries so DST spring-forward and
 * fall-back days (including midnight transitions) are exact.
 */
export function startOfLocalDayUtc(day: string, timezone: string): number {
  const parts = parseDayParts(day);
  if (!parts) {
    throw new Error(`Invalid day string: ${day}`);
  }
  const nominalUtc = Date.UTC(parts.year, parts.month - 1, parts.date);
  // IANA offsets span roughly UTC-12 to UTC+14; +-18h always brackets the transition.
  let lo = nominalUtc - 18 * 3_600_000;
  let hi = nominalUtc + 18 * 3_600_000;

  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (localDay(mid, timezone) < day) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  // Snap to exact second boundary where localDay flips to >= day.
  const rounded = Math.ceil(hi / 1000) * 1000;
  return localDay(rounded - 1000, timezone) < day ? rounded : rounded - 1000;
}

/**
 * Exact UTC epoch ms bounds [startMs, endMs) for `day` in `timezone`.
 * Returns 23h on DST spring-forward days and 25h on DST fall-back days.
 */
export function dayBoundsUtc(day: string, timezone: string): { startMs: number; endMs: number } {
  const startMs = startOfLocalDayUtc(day, timezone);
  const endMs = startOfLocalDayUtc(addDays(day, 1), timezone);
  return { startMs, endMs };
}
