"use client";

import * as React from "react";
import { CalendarPlus, Check, Copy, Download, ExternalLink, Rss } from "lucide-react";
import { CountdownChip } from "@/components/features/contests/countdown-chip";
import { useCommandCenter } from "@/components/providers/command-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import {
  formatDuration,
  formatLocalDayHeading,
  formatLocalDayKey,
  formatLocalStartTime,
} from "@/lib/contests/format";
import type { UpcomingContestRow } from "@/lib/db/queries";
import { buildGoogleCalendarUrl } from "@/lib/ics";
import { isEditableTarget } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

export interface ContestRadarProps {
  contests: UpcomingContestRow[];
  timezone: string;
  feedUrl: string;
}

export function ContestRadar({ contests, timezone, feedUrl }: ContestRadarProps) {
  const { isOverlayOpen } = useCommandCenter();
  const [copied, setCopied] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [focusedIndex, setFocusedIndex] = React.useState(0);
  const linkRefs = React.useRef<Map<number, HTMLAnchorElement>>(new Map());

  const filteredContests = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contests;
    return contests.filter(
      (c) => c.name.toLowerCase().includes(q) || c.type.toLowerCase().includes(q),
    );
  }, [contests, searchQuery]);

  const clampedFocusIndex =
    filteredContests.length === 0 ? 0 : Math.min(focusedIndex, filteredContests.length - 1);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isOverlayOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (filteredContests.length === 0) return;

      const current = filteredContests[clampedFocusIndex];
      if (event.key === "j") {
        event.preventDefault();
        const nextIdx = Math.min(filteredContests.length - 1, clampedFocusIndex + 1);
        setFocusedIndex(nextIdx);
        const nextItem = filteredContests[nextIdx];
        if (nextItem) linkRefs.current.get(nextItem.id)?.focus();
      } else if (event.key === "k") {
        event.preventDefault();
        const prevIdx = Math.max(0, clampedFocusIndex - 1);
        setFocusedIndex(prevIdx);
        const prevItem = filteredContests[prevIdx];
        if (prevItem) linkRefs.current.get(prevItem.id)?.focus();
      } else if (event.key === "o" && current) {
        event.preventDefault();
        window.open(
          `https://codeforces.com/contests/${String(current.id)}`,
          "_blank",
          "noopener,noreferrer",
        );
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [clampedFocusIndex, filteredContests, isOverlayOpen]);

  const grouped = React.useMemo(() => {
    const groups: Array<{ dayKey: string; heading: string; items: UpcomingContestRow[] }> = [];
    const byKey = new Map<
      string,
      { dayKey: string; heading: string; items: UpcomingContestRow[] }
    >();

    for (const contest of filteredContests) {
      const dayKey = formatLocalDayKey(contest.startTime, timezone);
      let group = byKey.get(dayKey);
      if (!group) {
        group = {
          dayKey,
          heading: formatLocalDayHeading(contest.startTime, timezone),
          items: [],
        };
        byKey.set(dayKey, group);
        groups.push(group);
      }
      group.items.push(contest);
    }

    return groups;
  }, [filteredContests, timezone]);

  async function handleCopyFeed() {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 2500);
    } catch {
      // Clipboard blocked in some headless contexts; user can still copy from input.
    }
  }

  return (
    <div data-page="contests" className="grid gap-4 xl:grid-cols-[1fr_var(--right-rail)]">
      <Panel
        title="Upcoming Codeforces contests"
        state={contests.length === 0 ? "empty" : "ready"}
        action={
          contests.length > 0 ? (
            <span className="hidden font-mono text-xs text-muted sm:inline">j/k · o · /</span>
          ) : undefined
        }
        empty={{ message: "No rated rounds this week. Good time to upsolve." }}
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <label htmlFor="contests-search" className="sr-only">
              Filter upcoming contests
            </label>
            <Input
              id="contests-search"
              type="search"
              data-page-search="true"
              data-testid="contests-search-input"
              placeholder="Filter contests (press /)…"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
              }}
              className="text-xs"
            />
          </div>

          {grouped.length === 0 ? (
            <div className="rounded-md border border-border bg-surface-2 p-4 font-mono text-sm text-muted">
              <span className="text-accent">$ </span>No contests match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : null}

          {grouped.map((group) => (
            <section key={group.dayKey} aria-label={group.heading} className="space-y-2.5">
              <h3 className="font-mono text-xs font-medium tracking-wide text-muted uppercase">
                {group.heading}
              </h3>

              <ul className="space-y-2">
                {group.items.map((contest) => {
                  const flatIdx = filteredContests.findIndex((c) => c.id === contest.id);
                  const isFocused = flatIdx === clampedFocusIndex;
                  const cfUrl = `https://codeforces.com/contests/${String(contest.id)}`;
                  const gcalUrl = buildGoogleCalendarUrl(contest);
                  const icsUrl = `/api/ics/contest/${String(contest.id)}`;

                  return (
                    <li
                      key={contest.id}
                      className={cn(
                        "flex flex-col justify-between gap-3 rounded-md border bg-surface-2 p-3 transition-colors sm:flex-row sm:items-center",
                        isFocused ? "border-accent" : "border-border hover:border-border-strong",
                      )}
                    >
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            ref={(el) => {
                              if (el) linkRefs.current.set(contest.id, el);
                              else linkRefs.current.delete(contest.id);
                            }}
                            href={cfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onFocus={() => {
                              if (flatIdx >= 0) setFocusedIndex(flatIdx);
                            }}
                            className="font-medium text-text hover:text-accent"
                          >
                            {contest.name}
                          </a>
                          <Badge tone="muted">{contest.type}</Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted tabular">
                          <span>{formatLocalStartTime(contest.startTime, timezone)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDuration(contest.durationSeconds)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <CountdownChip startTimeIso={contest.startTime} />

                        <Button asChild size="sm" variant="secondary">
                          <a href={icsUrl} download={`cf-${String(contest.id)}.ics`}>
                            <Download aria-hidden="true" className="size-3.5" />
                            <span>.ics</span>
                          </a>
                        </Button>

                        <Button asChild size="sm" variant="secondary">
                          <a href={gcalUrl} target="_blank" rel="noopener noreferrer">
                            <CalendarPlus aria-hidden="true" className="size-3.5" />
                            <span>Google Cal</span>
                          </a>
                        </Button>

                        <Button asChild size="sm" variant="ghost">
                          <a
                            href={cfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${contest.name} on Codeforces`}
                          >
                            <ExternalLink aria-hidden="true" className="size-3.5" />
                            <span className="sr-only">Open on Codeforces</span>
                          </a>
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </Panel>

      <div className="space-y-4">
        <Panel title="Personal calendar feed">
          <div className="space-y-3">
            <p className="text-xs text-muted">
              Subscribe in Apple Calendar, Google Calendar, or Thunderbird. Events keep stable UIDs
              so schedule changes update in place.
            </p>

            <div className="flex items-center gap-2">
              <label htmlFor="ics-feed-url" className="sr-only">
                Personal calendar feed URL
              </label>
              <input
                id="ics-feed-url"
                readOnly
                value={feedUrl}
                onFocus={(e) => {
                  e.currentTarget.select();
                }}
                className="min-h-9 min-w-0 flex-1 rounded-md border border-border bg-bg px-2.5 py-1.5 font-mono text-xs text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  void handleCopyFeed();
                }}
              >
                {copied ? (
                  <>
                    <Check aria-hidden="true" className="size-3.5 text-success" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy aria-hidden="true" className="size-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </Button>
            </div>

            <div className="flex items-center justify-between pt-1 font-mono text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Rss aria-hidden="true" className="size-3.5 text-accent" />
                <span>RFC 5545 · 1h &amp; 10m alarms</span>
              </span>
              <a href={feedUrl} className="text-accent hover:underline">
                Open .ics
              </a>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
