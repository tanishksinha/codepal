"use client";

import * as React from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  Calendar,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  Trophy,
} from "lucide-react";
import { createHackathonCard } from "@/app/actions/hackathons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import type { HackathonCardView, OpportunitySourceStatus } from "@/lib/db/hackathons";
import { formatDeadlineLocal, type HackathonMode } from "@/lib/hackathons/deadlines";
import {
  filterDiscoverOpportunities,
  type DiscoverDateRange,
  type DiscoverOpportunity,
} from "@/lib/hackathons/discover";

export interface DiscoverTabProps {
  initialOpportunities: DiscoverOpportunity[];
  initialSources: OpportunitySourceStatus[];
  savedOpportunityIds: Set<string>;
  timezone: string;
  onCardSaved: (card: HackathonCardView) => void;
}

export function DiscoverTab({
  initialOpportunities,
  initialSources,
  savedOpportunityIds,
  timezone,
  onCardSaved,
}: DiscoverTabProps) {
  const { pushToast } = useToast();
  const [opportunities, setOpportunities] =
    React.useState<DiscoverOpportunity[]>(initialOpportunities);
  const [sources, setSources] = React.useState<OpportunitySourceStatus[]>(initialSources);
  const [refreshing, setRefreshing] = React.useState(false);
  const [savingId, setSavingId] = React.useState<string | null>(null);

  const [modeFilter, setModeFilter] = React.useState<"all" | HackathonMode>("all");
  const [dateRange, setDateRange] = React.useState<DiscoverDateRange>("all");
  const [query, setQuery] = React.useState("");
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);

  const refreshOpportunities = React.useCallback(async (force: boolean) => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/opportunities/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          sources?: OpportunitySourceStatus[];
          opportunities?: DiscoverOpportunity[];
        };
        if (data.sources) setSources(data.sources);
        if (data.opportunities) setOpportunities(data.opportunities);
      }
    } catch {
      // Keep cached data visible
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Lazy background refresh if any enabled source has no fresh cache timestamp
  React.useEffect(() => {
    const anyStale = initialSources.some((s) => s.fetchedAt === null);
    if (!anyStale) return;
    let cancelled = false;
    void fetch("/api/opportunities/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: false }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            sources?: OpportunitySourceStatus[];
            opportunities?: DiscoverOpportunity[];
          } | null,
        ) => {
          if (cancelled || !data) return;
          if (data.sources) setSources(data.sources);
          if (data.opportunities) setOpportunities(data.opportunities);
        },
      )
      .catch(() => {
        // Keep cached data visible
      });
    return () => {
      cancelled = true;
    };
  }, [initialSources]);

  // '/' keyboard shortcut focuses Discover search
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (!inField && e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const filtered = React.useMemo(
    () =>
      filterDiscoverOpportunities(opportunities, {
        mode: modeFilter,
        dateRange,
        query,
      }),
    [opportunities, modeFilter, dateRange, query],
  );

  async function handleSaveOpportunity(opp: DiscoverOpportunity) {
    if (savingId) return;
    setSavingId(opp.id);

    const initialDeadlines: Array<{ kind: "event" | "final"; label: string; dueAt: string }> = [];
    if (opp.startsAt) {
      initialDeadlines.push({ kind: "event", label: "Event starts", dueAt: opp.startsAt });
    }
    if (opp.endsAt) {
      initialDeadlines.push({ kind: "final", label: "Event ends", dueAt: opp.endsAt });
    }

    const res = await createHackathonCard({
      title: opp.title,
      url: opp.url,
      source: opp.source,
      sourceUrl: opp.sourceUrl,
      opportunityId: opp.id,
      status: "saved",
      mode: opp.mode,
      location: opp.location,
      prizeText: opp.prizeText,
      eligibility: opp.eligibility,
      deadlines: initialDeadlines,
    });

    setSavingId(null);
    if (!res.ok) {
      pushToast({ title: "Could not save event", description: res.error, variant: "danger" });
      return;
    }

    onCardSaved(res.card);
    pushToast({ title: `Saved "${opp.title}" to board` });
  }

  return (
    <div className="space-y-4" data-testid="discover-tab">
      {/* Attribution & per-source availability bar (SPEC §5) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>
            Upcoming events powered by{" "}
            <a
              href="https://ctftime.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-accent hover:underline"
            >
              CTFtime
            </a>{" "}
            (cached 6 h).
          </span>
          {sources.map((src) =>
            src.status === "unavailable" ? (
              <Badge
                key={src.source}
                tone="warning"
                data-testid={`source-unavailable-${src.source}`}
              >
                <AlertTriangle aria-hidden="true" className="size-3" />
                <span>{src.label}: source unavailable</span>
              </Badge>
            ) : null,
          )}
        </div>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={refreshing}
          onClick={() => {
            void refreshOpportunities(true);
          }}
          data-testid="discover-refresh-btn"
        >
          <RefreshCw
            aria-hidden="true"
            className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted"
          />
          <label htmlFor="discover-search" className="sr-only">
            Filter events by keyword
          </label>
          <Input
            ref={searchInputRef}
            id="discover-search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            placeholder="Search events (/ to focus)..."
            data-testid="discover-search-input"
            className="pl-8 text-xs"
          />
        </div>

        <label htmlFor="discover-mode-filter" className="sr-only">
          Filter by mode
        </label>
        <select
          id="discover-mode-filter"
          value={modeFilter}
          onChange={(e) => {
            setModeFilter(e.target.value as "all" | HackathonMode);
          }}
          data-testid="discover-mode-filter"
          className="min-h-9 rounded-md border border-border bg-surface px-2.5 font-mono text-xs text-text"
        >
          <option value="all">All modes</option>
          <option value="online">Online</option>
          <option value="offline">Offline</option>
          <option value="hybrid">Hybrid</option>
        </select>

        <label htmlFor="discover-range-filter" className="sr-only">
          Filter by date range
        </label>
        <select
          id="discover-range-filter"
          value={dateRange}
          onChange={(e) => {
            setDateRange(e.target.value as DiscoverDateRange);
          }}
          data-testid="discover-range-filter"
          className="min-h-9 rounded-md border border-border bg-surface px-2.5 font-mono text-xs text-text"
        >
          <option value="all">Any date</option>
          <option value="7d">Next 7 days</option>
          <option value="30d">Next 30 days</option>
          <option value="90d">Next 90 days</option>
        </select>
      </div>

      {/* Results */}
      {refreshing && opportunities.length === 0 ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="space-y-2 rounded-[var(--radius-card)] border border-border bg-surface p-4"
            >
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-8 w-28" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Panel
          title="Discover"
          state="empty"
          empty={{
            message:
              opportunities.length === 0
                ? "No upcoming events cached yet. Click Refresh or add any Unstop/Devfolio link directly."
                : "No events match your current filters.",
          }}
        />
      ) : (
        <ul
          className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"
          data-testid="discover-results-list"
        >
          {filtered.map((opp) => {
            const isSaved = savedOpportunityIds.has(opp.id);
            return (
              <li
                key={opp.id}
                data-testid={`discover-item-${opp.externalId}`}
                className="flex flex-col justify-between gap-3 rounded-[var(--radius-card)] border border-border bg-surface p-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="accent">{opp.source === "ctftime" ? "CTFtime" : "Devpost"}</Badge>
                    <Badge tone="muted" className="capitalize">
                      {opp.mode}
                    </Badge>
                    {opp.eligibility ? <Badge tone="neutral">{opp.eligibility}</Badge> : null}
                  </div>

                  <h3 className="text-sm font-semibold text-text">{opp.title}</h3>

                  {opp.startsAt ? (
                    <p className="flex items-center gap-1.5 font-mono text-xs text-muted tabular">
                      <Calendar aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
                      <span>{formatDeadlineLocal(opp.startsAt, timezone)}</span>
                    </p>
                  ) : null}

                  {opp.location ? (
                    <p className="flex items-center gap-1.5 text-xs text-muted">
                      <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                      <span>{opp.location}</span>
                    </p>
                  ) : null}

                  {opp.prizeText ? (
                    <p className="line-clamp-2 flex items-start gap-1.5 font-mono text-xs text-muted">
                      <Trophy
                        aria-hidden="true"
                        className="mt-0.5 size-3.5 shrink-0 text-warning"
                      />
                      <span>{opp.prizeText}</span>
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <a
                    href={opp.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`discover-linkback-${opp.externalId}`}
                    className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
                  >
                    <span>View on {opp.source === "ctftime" ? "CTFtime" : "Devpost"}</span>
                    <ExternalLink aria-hidden="true" className="size-3" />
                  </a>

                  {isSaved ? (
                    <Badge tone="success">
                      <BookmarkCheck aria-hidden="true" className="size-3" />
                      <span>On board</span>
                    </Badge>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={savingId === opp.id}
                      data-testid={`discover-save-${opp.externalId}`}
                      onClick={() => {
                        void handleSaveOpportunity(opp);
                      }}
                    >
                      <BookmarkPlus aria-hidden="true" className="size-3.5" />
                      <span>{savingId === opp.id ? "Saving…" : "Save to board"}</span>
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
