import type { Metadata } from "next";
import { AlertTriangle, Flame, GraduationCap, Snowflake } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActivityGridKeyboardNav } from "@/components/features/activity/activity-grid-interactive";
import { DeleteManualButton } from "@/components/features/activity/delete-manual-button";
import { HeatmapView, type HeatmapViewMode } from "@/components/features/activity/heatmap-view";
import { ManualLogForm } from "@/components/features/activity/manual-log-panel";
import { StreakProtectionsPanel } from "@/components/features/activity/streak-protections-panel";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { ACTIVITY_CONFIG, MANUAL_ACTIVITY_KINDS } from "@/config/activity";
import {
  buildTrailingWeeksGrid,
  buildYearHeatmapGrid,
  getProtectionKindForDay,
  heatmapLevel,
  isValidDayString,
} from "@/lib/activity";
import { getUserActivitySnapshot, type ActivityEventView } from "@/lib/db/activity";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Activity",
};

interface ActivityPageProps {
  searchParams: Promise<{
    year?: string;
    view?: string;
    day?: string;
  }>;
}

const MANUAL_KIND_LABELS: Record<string, string> = Object.fromEntries(
  MANUAL_ACTIVITY_KINDS.map((k) => [k.value, k.label]),
);

function formatEventDescription(ev: ActivityEventView): string {
  if (ev.source === "codeforces") {
    if (ev.kind === "rated_contest") {
      const name = typeof ev.meta.contestName === "string" ? ev.meta.contestName : ev.ref;
      return `Rated contest: ${name}`;
    }
    const idx = typeof ev.meta.index === "string" ? ev.meta.index : "";
    const name = typeof ev.meta.name === "string" ? ev.meta.name : ev.ref;
    const rating =
      typeof ev.meta.rating === "number" ? ` (${String(ev.meta.rating)})` : " (unrated)";
    return `Solved ${idx ? `${idx}. ` : ""}${name}${rating}`;
  }
  if (ev.source === "github") {
    const count = typeof ev.meta.contributions === "number" ? ev.meta.contributions : 0;
    const noun = count === 1 ? "contribution" : "contributions";
    return `GitHub: ${String(count)} ${noun}`;
  }
  const label = MANUAL_KIND_LABELS[ev.kind] ?? ev.kind;
  const note = typeof ev.meta.note === "string" && ev.meta.note ? ` — ${ev.meta.note}` : "";
  return `${label}${note}`;
}

export default async function ActivityPage({ searchParams }: ActivityPageProps) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/");

  const [{ data: profile }, params] = await Promise.all([
    supabase
      .from("profiles")
      .select("timezone, cf_handle, github_username")
      .eq("id", user.id)
      .maybeSingle(),
    searchParams,
  ]);

  const timezone = profile?.timezone ?? "Asia/Kolkata";
  const snapshot = await getUserActivitySnapshot(supabase, user.id, timezone);

  const viewMode: HeatmapViewMode = params.view === "source" ? "source" : "combined";
  const requestedYear =
    params.year && /^\d{4}$/.test(params.year) ? Number.parseInt(params.year, 10) : null;
  const selectedYear =
    requestedYear !== null && snapshot.availableYears.includes(requestedYear)
      ? requestedYear
      : null;

  const selectedDay =
    params.day && isValidDayString(params.day) && params.day <= snapshot.today
      ? params.day
      : snapshot.today;

  const grid =
    selectedYear !== null
      ? buildYearHeatmapGrid({
          year: selectedYear,
          today: snapshot.today,
          summary: snapshot.summary,
          protections: snapshot.protections,
        })
      : buildTrailingWeeksGrid({
          weeks: ACTIVITY_CONFIG.fullHeatmapWeeks,
          today: snapshot.today,
          summary: snapshot.summary,
          protections: snapshot.protections,
        });

  const buildActivityHref = (overrides: {
    year?: string | null;
    view?: HeatmapViewMode;
    day?: string;
  }) => {
    const q = new URLSearchParams();
    const y =
      overrides.year === undefined ? (selectedYear ? String(selectedYear) : null) : overrides.year;
    const v = overrides.view ?? viewMode;
    const d = overrides.day ?? selectedDay;
    if (y) q.set("year", y);
    if (v === "source") q.set("view", "source");
    if (d && d !== snapshot.today) q.set("day", d);
    const qs = q.toString();
    return qs ? `/activity?${qs}` : "/activity";
  };

  const dayEvents = snapshot.events.filter((e) => e.day === selectedDay);
  const dayTotal = snapshot.summary.totalsByDay[selectedDay] ?? 0;
  const dayLevel = heatmapLevel(dayTotal);
  const dayProtection = getProtectionKindForDay(snapshot.protections, selectedDay);

  const ghUnavailable =
    Boolean(profile?.github_username) &&
    (snapshot.githubSync?.status === "error" ||
      snapshot.githubSync?.lastError === "github_unavailable");

  return (
    <div data-page="activity" className="space-y-4">
      {/* Top metrics strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div
          data-testid="activity-metric-current"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <p className="font-mono text-xs text-muted uppercase">Current streak</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Flame aria-hidden="true" className="size-5 text-orange" />
            <span className="font-mono text-xl font-bold text-text tabular">
              {String(snapshot.streak.currentStreak)}d
            </span>
            {snapshot.streak.atRisk ? (
              <Badge tone="warning" data-testid="activity-at-risk-badge">
                <AlertTriangle aria-hidden="true" className="size-3" />
                <span>At risk</span>
              </Badge>
            ) : null}
            {snapshot.streak.examModeActive ? (
              <Badge tone="warning">
                <GraduationCap aria-hidden="true" className="size-3" />
                <span>Exam</span>
              </Badge>
            ) : null}
          </div>
        </div>

        <div
          data-testid="activity-metric-longest"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <p className="font-mono text-xs text-muted uppercase">Longest streak</p>
          <p className="mt-1 font-mono text-xl font-bold text-text tabular">
            {String(snapshot.streak.longestStreak)}d
          </p>
        </div>

        <div
          data-testid="activity-metric-today"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <p className="font-mono text-xs text-muted uppercase">Today</p>
          <p className="mt-1 font-mono text-xl font-bold text-text tabular">
            {String(snapshot.streak.todayPoints)}{" "}
            <span className="text-sm font-normal text-muted">
              {snapshot.streak.todayPoints === 1 ? "pt" : "pts"}
            </span>
          </p>
        </div>

        <div
          data-testid="activity-metric-freezes"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <p className="font-mono text-xs text-muted uppercase">Freezes left</p>
          <div className="mt-1 flex items-center gap-2">
            <Snowflake aria-hidden="true" className="size-5 text-info" />
            <span className="font-mono text-xl font-bold text-text tabular">
              {String(snapshot.streak.freezesLeftThisMonth)} /{" "}
              {String(ACTIVITY_CONFIG.freezesPerMonth)}
            </span>
          </div>
        </div>
      </div>

      {/* Full-year / 53-week Builder Heatmap */}
      <Panel
        title="Builder heatmap"
        data-testid="activity-heatmap-panel"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* Combined vs By source toggle */}
            <div
              role="group"
              aria-label="Heatmap display mode"
              className="inline-flex rounded-md border border-border bg-bg p-0.5 font-mono text-xs"
            >
              <Link
                href={buildActivityHref({ view: "combined" })}
                aria-current={viewMode === "combined" ? "true" : undefined}
                data-testid="heatmap-view-combined"
                className={cn(
                  "rounded-sm px-2 py-1 transition-colors",
                  viewMode === "combined"
                    ? "bg-surface-2 font-medium text-text"
                    : "text-muted hover:text-text",
                )}
              >
                Combined
              </Link>
              <Link
                href={buildActivityHref({ view: "source" })}
                aria-current={viewMode === "source" ? "true" : undefined}
                data-testid="heatmap-view-source"
                className={cn(
                  "rounded-sm px-2 py-1 transition-colors",
                  viewMode === "source"
                    ? "bg-surface-2 font-medium text-text"
                    : "text-muted hover:text-text",
                )}
              >
                By source
              </Link>
            </div>

            {/* Year switcher */}
            <div
              role="group"
              aria-label="Heatmap year"
              className="inline-flex flex-wrap rounded-md border border-border bg-bg p-0.5 font-mono text-xs"
            >
              <Link
                href={buildActivityHref({ year: null })}
                aria-current={selectedYear === null ? "true" : undefined}
                data-testid="heatmap-year-rolling"
                className={cn(
                  "rounded-sm px-2 py-1 transition-colors",
                  selectedYear === null
                    ? "bg-surface-2 font-medium text-text"
                    : "text-muted hover:text-text",
                )}
              >
                53w
              </Link>
              {snapshot.availableYears.map((yr) => (
                <Link
                  key={yr}
                  href={buildActivityHref({ year: String(yr) })}
                  aria-current={selectedYear === yr ? "true" : undefined}
                  data-testid={`heatmap-year-${String(yr)}`}
                  className={cn(
                    "rounded-sm px-2 py-1 tabular transition-colors",
                    selectedYear === yr
                      ? "bg-surface-2 font-medium text-text"
                      : "text-muted hover:text-text",
                  )}
                >
                  {String(yr)}
                </Link>
              ))}
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          {ghUnavailable ? (
            <div
              role="status"
              data-testid="github-source-unavailable"
              className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 font-mono text-xs text-warning"
            >
              GitHub source unavailable — showing cached Codeforces and manual activity.
            </div>
          ) : null}

          <ActivityGridKeyboardNav>
            <HeatmapView
              grid={grid}
              mode={viewMode}
              selectedDay={selectedDay}
              cellHrefBuilder={(day) => buildActivityHref({ day })}
              data-testid="activity-full-heatmap"
            />
          </ActivityGridKeyboardNav>

          {snapshot.events.length === 0 ? (
            <p
              data-testid="activity-empty-prompt"
              className="rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-muted"
            >
              <span className="text-accent">$ </span>no activity yet. solve one, push one, or log
              one.
            </p>
          ) : null}
        </div>
      </Panel>

      {/* Main 2-column detail layout: Day detail + Manual log | Protections + Streak history */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          {/* Selected day details */}
          <Panel
            title={`Day detail — ${selectedDay}`}
            data-testid="activity-day-detail"
            action={
              <span className="font-mono text-xs text-muted tabular">
                {String(dayTotal)} {dayTotal === 1 ? "pt" : "pts"} · L{String(dayLevel)}
              </span>
            }
          >
            <div className="space-y-3">
              {dayProtection ? (
                <div className="flex items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-xs">
                  <Badge tone={dayProtection === "freeze" ? "info" : "warning"}>
                    {dayProtection === "freeze"
                      ? "Streak freeze"
                      : dayProtection === "exam"
                        ? "Exam mode"
                        : "Vacation"}
                  </Badge>
                  <span className="text-muted">Protected day — does not break your streak.</span>
                </div>
              ) : null}

              {dayEvents.length === 0 ? (
                <p className="font-mono text-xs text-muted">
                  <span className="text-accent">$ </span>No events recorded on {selectedDay}.
                </p>
              ) : (
                <ul className="space-y-2" aria-label={`Activity events on ${selectedDay}`}>
                  {dayEvents.map((ev) => (
                    <li
                      key={ev.id}
                      data-testid={`day-event-${ev.source}`}
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            tone={
                              ev.source === "codeforces"
                                ? "accent"
                                : ev.source === "github"
                                  ? "success"
                                  : "muted"
                            }
                          >
                            {ev.source === "codeforces"
                              ? "CF"
                              : ev.source === "github"
                                ? "GH"
                                : "Manual"}
                          </Badge>
                          <span className="truncate font-medium text-text">
                            {formatEventDescription(ev)}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono font-semibold text-success tabular">
                          +{String(ev.points)}
                        </span>
                        {ev.source === "manual" ? (
                          <DeleteManualButton id={ev.id} label={formatEventDescription(ev)} />
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>

          {/* Manual log form (10-second form) */}
          <Panel title="Log manual activity" data-testid="activity-manual-log-panel">
            <div id="log">
              <ManualLogForm
                key={selectedDay}
                defaultDay={selectedDay}
                maxDay={snapshot.today}
                idPrefix="activity-log"
              />
            </div>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          {/* Streak protections: exam mode, freezes, vacation ranges */}
          <Panel title="Streak protections" data-testid="activity-protections-panel">
            <StreakProtectionsPanel
              today={snapshot.today}
              examModeActive={snapshot.streak.examModeActive}
              freezesLeftThisMonth={snapshot.streak.freezesLeftThisMonth}
              eligibleFreezeDays={snapshot.eligibleFreezeDays}
              protections={snapshot.protections}
            />
          </Panel>

          {/* Streak history */}
          <Panel
            title="Streak history"
            data-testid="activity-streak-history"
            state={snapshot.streak.history.length === 0 ? "empty" : "ready"}
            empty={{ message: "No active streaks recorded yet." }}
          >
            <ul className="space-y-2" aria-label="Streak runs">
              {snapshot.streak.history.slice(0, 8).map((run) => (
                <li
                  key={`${run.startDay}-${run.endDay}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs tabular"
                >
                  <span className="text-text">
                    {run.startDay} → {run.endDay}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-success">
                      {String(run.length)} {run.length === 1 ? "day" : "days"}
                    </span>
                    {run.protectedDaysUsed > 0 ? (
                      <span className="text-muted">({String(run.protectedDaysUsed)} skipped)</span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
