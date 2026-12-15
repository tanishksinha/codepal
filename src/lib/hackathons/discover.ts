import type { HackathonMode } from "./deadlines";

export type DiscoverSource = "ctftime" | "devpost";
export type DiscoverDateRange = "all" | "7d" | "30d" | "90d";

export interface DiscoverOpportunity {
  id: string;
  source: DiscoverSource;
  externalId: string;
  title: string;
  url: string;
  sourceUrl: string;
  mode: HackathonMode;
  location: string | null;
  prizeText: string | null;
  eligibility: string | null;
  startsAt: string | null;
  endsAt: string | null;
  registrationDeadline: string | null;
  fetchedAt: string;
}

export interface DiscoverFilterState {
  mode: "all" | HackathonMode;
  dateRange: DiscoverDateRange;
  source?: "all" | DiscoverSource;
  query: string;
}

const DAY_MS = 86_400_000;

const RANGE_DAYS: Record<Exclude<DiscoverDateRange, "all">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

/**
 * Pure filter for the Discover tab (mode, date range, source, text search).
 */
export function filterDiscoverOpportunities(
  items: readonly DiscoverOpportunity[],
  filter: DiscoverFilterState,
  now: Date = new Date(),
): DiscoverOpportunity[] {
  const normalizedQuery = filter.query.trim().toLowerCase();
  const nowMs = now.getTime();
  const maxDateMs =
    filter.dateRange === "all" ? null : nowMs + RANGE_DAYS[filter.dateRange] * DAY_MS;

  return items.filter((item) => {
    if (filter.mode !== "all" && item.mode !== filter.mode) {
      return false;
    }

    if (filter.source && filter.source !== "all" && item.source !== filter.source) {
      return false;
    }

    if (maxDateMs !== null) {
      const anchorIso = item.startsAt ?? item.registrationDeadline ?? item.endsAt;
      if (!anchorIso) return false;
      const anchorMs = new Date(anchorIso).getTime();
      if (!Number.isFinite(anchorMs) || anchorMs > maxDateMs) {
        return false;
      }
    }

    if (normalizedQuery) {
      const haystack = [
        item.title,
        item.location ?? "",
        item.prizeText ?? "",
        item.eligibility ?? "",
        item.source,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });
}
