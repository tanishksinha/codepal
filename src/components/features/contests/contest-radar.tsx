"use client";

import * as React from "react";
import { CalendarPlus, Check, Copy, Download, ExternalLink, Rss } from "lucide-react";
import { CountdownChip } from "@/components/features/contests/countdown-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import {
  formatDuration,
  formatLocalDayHeading,
  formatLocalDayKey,
  formatLocalStartTime,
} from "@/lib/contests/format";
import type { UpcomingContestRow } from "@/lib/db/queries";
import { buildGoogleCalendarUrl } from "@/lib/ics";

export interface ContestRadarProps {
  contests: UpcomingContestRow[];
  timezone: string;
  feedUrl: string;
}

export function ContestRadar({ contests, timezone, feedUrl }: ContestRadarProps) {
  const [copied, setCopied] = React.useState(false);

  const grouped = React.useMemo(() => {
    const groups: Array<{ dayKey: string; heading: string; items: UpcomingContestRow[] }> = [];
    const byKey = new Map<
      string,
      { dayKey: string; heading: string; items: UpcomingContestRow[] }
    >();

    for (const contest of contests) {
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
  }, [contests, timezone]);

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
        empty={{ message: "No rated rounds this week. Good time to upsolve." }}
      >
        <div className="space-y-6">
          {grouped.map((group) => (
            <section key={group.dayKey} aria-label={group.heading} className="space-y-2.5">
              <h3 className="font-mono text-xs font-medium tracking-wide text-muted uppercase">
                {group.heading}
              </h3>

              <ul className="space-y-2">
                {group.items.map((contest) => {
                  const cfUrl = `https://codeforces.com/contests/${String(contest.id)}`;
                  const gcalUrl = buildGoogleCalendarUrl(contest);
                  const icsUrl = `/api/ics/contest/${String(contest.id)}`;

                  return (
                    <li
                      key={contest.id}
                      className="flex flex-col justify-between gap-3 rounded-md border border-border bg-surface-2 p-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={cfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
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
