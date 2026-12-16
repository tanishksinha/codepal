"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarPlus, Check, Clock, Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import { markUpsolveSolved, snoozeUpsolveItem } from "@/app/actions/upsolve";
import { CountdownChip } from "@/components/features/contests/countdown-chip";
import { DeadlineCountdownChip } from "@/components/features/hackathons/deadline-countdown-chip";
import { DailyTrioPanel } from "@/components/features/today/daily-trio-panel";
import { useSyncStatus } from "@/components/providers/sync-provider";
import { UPSOLVE_QUERY_KEY } from "@/lib/query-keys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import {
  formatAgeShort,
  formatDuration,
  formatLocalStartTime,
  getVerdictChip,
} from "@/lib/contests/format";
import type { UpcomingDeadlineView } from "@/lib/db/hackathons";
import type { UpcomingContestRow, UpsolveItemView } from "@/lib/db/queries";
import type { DailyTrioBundle } from "@/lib/db/trio";
import { formatDeadlineLocal } from "@/lib/hackathons/deadlines";
import { buildGoogleCalendarUrl } from "@/lib/ics";

export interface TodayDashboardProps {
  contests: UpcomingContestRow[];
  upcomingDeadlines: UpcomingDeadlineView[];
  initialUpsolveItems: UpsolveItemView[];
  initialTrio: DailyTrioBundle;
  timezone: string;
  cfHandle: string | null;
  renderedAtMs: number;
  cockpitDensity?: boolean;
  githubStatusLabel?: string;
  heatmapSlot?: React.ReactNode;
  streakSlot?: React.ReactNode;
}

const THREE_HOURS_MS = 3 * 3_600_000;

function problemUrl(contestId: number, index: string): string {
  return `https://codeforces.com/contest/${String(contestId)}/problem/${encodeURIComponent(index)}`;
}

function formatNextSyncClock(lastSyncedAt: string | null, timezone: string): string {
  const baseMs = lastSyncedAt ? new Date(lastSyncedAt).getTime() : Date.now();
  const nextDate = new Date(baseMs + 30 * 60_000);
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone,
    }).format(nextDate);
  } catch {
    return "--:--";
  }
}

export function TodayDashboard({
  contests,
  upcomingDeadlines,
  initialUpsolveItems,
  initialTrio,
  timezone,
  cfHandle,
  renderedAtMs,
  cockpitDensity = false,
  githubStatusLabel = "gh unset",
  heatmapSlot,
  streakSlot,
}: TodayDashboardProps) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { syncState, isOffline } = useSyncStatus();
  const [solvingIds, setSolvingIds] = React.useState<Set<string>>(() => new Set());

  const { data: items } = useQuery<UpsolveItemView[]>({
    queryKey: UPSOLVE_QUERY_KEY,
    queryFn: () => Promise.resolve(initialUpsolveItems),
    initialData: initialUpsolveItems,
    staleTime: Infinity,
  });

  React.useEffect(() => {
    queryClient.setQueryData(UPSOLVE_QUERY_KEY, initialUpsolveItems);
  }, [initialUpsolveItems, queryClient]);

  const imminentContest = contests.find((c) => {
    const diff = new Date(c.startTime).getTime() - renderedAtMs;
    return diff > -c.durationSeconds * 1000 && diff <= THREE_HOURS_MS;
  });

  const topItem = items[0] ?? null;
  const topFive = items.slice(0, 5);
  const upNextContests = contests.slice(0, 3);

  async function handleSolve(item: UpsolveItemView) {
    const previous = queryClient.getQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY) ?? items;

    const commit = () => {
      queryClient.setQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY, (old = []) =>
        old.filter((i) => i.id !== item.id),
      );
    };

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion) {
      commit();
    } else {
      setSolvingIds((prev) => new Set(prev).add(item.id));
      window.setTimeout(() => {
        commit();
        setSolvingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }, 210);
    }

    const res = await markUpsolveSolved(item.id);
    if (!res.ok) {
      queryClient.setQueryData(UPSOLVE_QUERY_KEY, previous);
      pushToast({ title: "Could not mark solved", description: res.error, variant: "danger" });
    }
  }

  async function handleQuickSnooze(item: UpsolveItemView) {
    const previous = queryClient.getQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY) ?? items;
    queryClient.setQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY, (old = []) =>
      old.filter((i) => i.id !== item.id),
    );
    const res = await snoozeUpsolveItem({ id: item.id, days: 1 });
    if (!res.ok) {
      queryClient.setQueryData(UPSOLVE_QUERY_KEY, previous);
      pushToast({ title: "Could not snooze item", description: res.error, variant: "danger" });
    } else {
      pushToast({ title: `Snoozed ${item.problemIndex}. ${item.problemName} for 1 day` });
    }
  }

  const cfStatusText = isOffline
    ? `cf offline | ${githubStatusLabel}`
    : syncState.status === "running"
      ? `cf syncing (${syncState.progressLine ?? "in progress"}) | ${githubStatusLabel}`
      : syncState.status === "error"
        ? `cf error | ${githubStatusLabel} | retrying`
        : `cf ok | ${githubStatusLabel} | next sync ${formatNextSyncClock(syncState.lastSyncedAt ?? syncState.lastSuccessAt, timezone)}`;

  const upsolveQueuePanel = (
    <Panel
      title="Upsolve queue"
      state={topFive.length === 0 ? "empty" : "ready"}
      action={
        <Link
          href="/upsolve"
          className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
        >
          <span>See all ({String(items.length)})</span>
          <ArrowRight aria-hidden="true" className="size-3" />
        </Link>
      }
      empty={{ message: "Queue clear. Nothing owed. Go build." }}
    >
      <ul className="space-y-2" aria-label="Top upsolve items">
        {topFive.map((item) => {
          const isSolving = solvingIds.has(item.id);
          const chip = getVerdictChip(item.attemptVerdict);

          return (
            <li
              key={item.id}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-3 py-2.5 transition-opacity duration-150 ${isSolving ? "opacity-55" : "opacity-100"}`}
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={problemUrl(item.contestId, item.problemIndex)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="relative font-medium text-text hover:text-accent"
                  >
                    <span className="font-mono text-accent">{item.problemIndex}. </span>
                    <span>{item.problemName}</span>
                    {isSolving ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-1/2 h-0.5 origin-left animate-strike bg-success"
                      />
                    ) : null}
                  </a>
                  <Badge tone={item.rating !== null ? "accent" : "muted"}>
                    {item.rating !== null ? String(item.rating) : "unrated"}
                  </Badge>
                  <Badge tone={chip.tone}>{chip.label}</Badge>
                </div>
                <p className="truncate text-xs text-muted">{item.contestName}</p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void handleSolve(item);
                  }}
                  aria-label={`Mark ${item.problemIndex}. ${item.problemName} solved`}
                >
                  <Check aria-hidden="true" className="size-3.5 text-success" />
                  <span>Solved</span>
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );

  return (
    <div
      data-page="today"
      data-cockpit-density={cockpitDensity ? "true" : "false"}
      className="space-y-4"
    >
      <div
        className={
          cockpitDensity
            ? "grid gap-4 xl:grid-cols-[1fr_var(--right-rail)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_var(--right-rail)]"
            : "grid gap-4 xl:grid-cols-[1fr_var(--right-rail)]"
        }
      >
        {/* Column 1 (Radar in 3-col Cockpit density; Main top in 2-col) */}
        <div
          className={
            cockpitDensity
              ? "min-w-0 space-y-4 xl:col-start-1 2xl:col-start-1"
              : "min-w-0 space-y-4"
          }
        >
          {/* Next action hero: imminent contest (<3h) else top upsolve item */}
          {imminentContest ? (
            <Panel
              title="Next action — Contest starting soon"
              data-testid="today-hero-contest"
              action={<CountdownChip startTimeIso={imminentContest.startTime} />}
            >
              <div className="space-y-4">
                <div className="space-y-1">
                  <h3 className="text-lg font-semibold text-text">{imminentContest.name}</h3>
                  <p className="font-mono text-xs text-muted tabular">
                    {formatLocalStartTime(imminentContest.startTime, timezone)} ·{" "}
                    {formatDuration(imminentContest.durationSeconds)} · {imminentContest.type}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild size="sm">
                    <a
                      href={`https://codeforces.com/contests/${String(imminentContest.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span>Open on Codeforces</span>
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </a>
                  </Button>
                  <Button asChild size="sm" variant="secondary">
                    <a
                      href={`/api/ics/contest/${String(imminentContest.id)}`}
                      download={`cf-${String(imminentContest.id)}.ics`}
                    >
                      <Download aria-hidden="true" className="size-3.5" />
                      <span>.ics</span>
                    </a>
                  </Button>
                  <Button asChild size="sm" variant="secondary">
                    <a
                      href={buildGoogleCalendarUrl(imminentContest)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <CalendarPlus aria-hidden="true" className="size-3.5" />
                      <span>Google Cal</span>
                    </a>
                  </Button>
                </div>
              </div>
            </Panel>
          ) : (
            <Panel
              title="Next action"
              data-testid="today-hero-upsolve"
              state={topItem ? "ready" : "empty"}
              empty={{
                message: "Queue clear. Nothing owed. Go build.",
                action: !cfHandle ? (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/onboarding">Connect Codeforces handle</Link>
                  </Button>
                ) : undefined,
              }}
            >
              {topItem ? (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={problemUrl(topItem.contestId, topItem.problemIndex)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-lg font-semibold text-text hover:text-accent"
                      >
                        <span className="font-mono text-accent">{topItem.problemIndex}. </span>
                        {topItem.problemName}
                      </a>
                      <Badge tone={topItem.rating !== null ? "accent" : "muted"}>
                        {topItem.rating !== null ? String(topItem.rating) : "unrated"}
                      </Badge>
                      <Badge tone={getVerdictChip(topItem.attemptVerdict).tone}>
                        {getVerdictChip(topItem.attemptVerdict).label}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted">
                      {topItem.contestName} ·{" "}
                      <span className="font-mono tabular">
                        {formatAgeShort(topItem.contestEndTime)}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild size="sm">
                      <a
                        href={problemUrl(topItem.contestId, topItem.problemIndex)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>Open problem</span>
                        <ExternalLink aria-hidden="true" className="size-3.5" />
                      </a>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        void handleSolve(topItem);
                      }}
                    >
                      <Check aria-hidden="true" className="size-3.5 text-success" />
                      <span>Mark solved</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        void handleQuickSnooze(topItem);
                      }}
                    >
                      <Clock aria-hidden="true" className="size-3.5" />
                      <span>Snooze 1d</span>
                    </Button>
                  </div>
                </div>
              ) : null}
            </Panel>
          )}

          {/* Daily Trio (Warm-up, Stretch, CSES) */}
          <DailyTrioPanel initialTrio={initialTrio} cfHandle={cfHandle} />

          {!cockpitDensity ? (
            <>
              {upsolveQueuePanel}
              {heatmapSlot}
            </>
          ) : null}
        </div>

        {/* Column 2 in 3-col Cockpit density (>=1536px): Queue & heatmap */}
        {cockpitDensity ? (
          <div className="min-w-0 space-y-4 xl:col-start-1 2xl:col-start-2 2xl:row-start-1">
            {upsolveQueuePanel}
            {heatmapSlot}
          </div>
        ) : null}

        {/* Right rail: Up next (contests + nearest 3 hackathon deadlines + streak) */}
        <aside
          aria-label="Up next"
          className={
            cockpitDensity
              ? "space-y-4 xl:col-start-2 xl:row-span-2 xl:row-start-1 2xl:col-start-3 2xl:row-span-1 2xl:row-start-1"
              : "space-y-4"
          }
        >
          <Panel
            title="Up next"
            state={upNextContests.length === 0 ? "empty" : "ready"}
            action={
              <Link
                href="/contests"
                className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
              >
                <span>All contests</span>
                <ArrowRight aria-hidden="true" className="size-3" />
              </Link>
            }
            empty={{ message: "No rated rounds this week. Good time to upsolve." }}
          >
            <ul className="space-y-2.5">
              {upNextContests.map((contest) => (
                <li
                  key={contest.id}
                  className="space-y-2 rounded-md border border-border bg-surface-2 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <a
                      href={`https://codeforces.com/contests/${String(contest.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-text hover:text-accent"
                    >
                      {contest.name}
                    </a>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-muted tabular">
                      {formatLocalStartTime(contest.startTime, timezone)}
                    </span>
                    <CountdownChip startTimeIso={contest.startTime} />
                  </div>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel
            title="Hackathon deadlines"
            data-testid="today-up-next-deadlines"
            state={upcomingDeadlines.length === 0 ? "empty" : "ready"}
            action={
              <Link
                href="/hackathons"
                className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
              >
                <span>Board</span>
                <ArrowRight aria-hidden="true" className="size-3" />
              </Link>
            }
            empty={{ message: "No open hackathon deadlines. Add a card on the board." }}
          >
            <ul className="space-y-2.5">
              {upcomingDeadlines.map((dl) => (
                <li
                  key={dl.id}
                  data-testid={`today-deadline-${dl.id}`}
                  className="space-y-2 rounded-md border border-border bg-surface-2 p-3"
                >
                  <div className="space-y-0.5">
                    <Link
                      href={`/hackathons?card=${encodeURIComponent(dl.cardId)}`}
                      className="block text-sm font-medium text-text hover:text-accent"
                    >
                      {dl.cardTitle}
                    </Link>
                    <p className="font-mono text-xs text-muted">{dl.label}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-muted tabular">
                      {formatDeadlineLocal(dl.dueAt, timezone)}
                    </span>
                    <DeadlineCountdownChip dueAtIso={dl.dueAt} />
                  </div>
                </li>
              ))}
            </ul>
          </Panel>

          {streakSlot}
        </aside>
      </div>

      {/* Monospaced terminal status line (SPEC section 11) */}
      <footer
        data-testid="today-status-line"
        className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-1.5 font-mono text-xs text-muted tabular"
      >
        <span>{cfStatusText}</span>
        {cfHandle ? <span>handle: {cfHandle}</span> : <span>no cf handle</span>}
      </footer>
    </div>
  );
}
