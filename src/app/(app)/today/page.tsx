import type { Metadata } from "next";
import { AlertTriangle, ArrowRight, Flame, GraduationCap, Snowflake } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { HeatmapView } from "@/components/features/activity/heatmap-view";
import { TodayDashboard } from "@/components/features/today/today-dashboard";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { ACTIVITY_CONFIG } from "@/config/activity";
import { buildTrailingWeeksGrid } from "@/lib/activity";
import { getUserActivitySnapshot } from "@/lib/db/activity";
import { getUpcomingHackathonDeadlines } from "@/lib/db/hackathons";
import { getUpcomingContests, getUpsolveItemsView } from "@/lib/db/queries";
import { getOrCreateTodayTrio } from "@/lib/db/trio";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Today",
};

export default async function TodayPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/");

  const now = new Date();
  const { data: profile } = await supabase
    .from("profiles")
    .select("timezone, cf_handle, github_username, cockpit_density")
    .eq("id", user.id)
    .maybeSingle();

  const timezone = profile?.timezone ?? "Asia/Kolkata";

  const [contests, upsolveItems, trio, upcomingDeadlines, activity] = await Promise.all([
    getUpcomingContests(supabase),
    getUpsolveItemsView(supabase, user.id, now),
    getOrCreateTodayTrio(user.id, timezone, now),
    getUpcomingHackathonDeadlines(supabase, user.id, 3, now),
    getUserActivitySnapshot(supabase, user.id, timezone, now),
  ]);

  const trailingGrid = buildTrailingWeeksGrid({
    weeks: ACTIVITY_CONFIG.todayHeatmapWeeks,
    today: activity.today,
    summary: activity.summary,
    protections: activity.protections,
  });

  // Server-rendered 26-week heatmap slot (0 KB added client JS — DECISIONS D-034).
  const heatmapSlot = (
    <Panel
      title="Builder heatmap (26 weeks)"
      data-testid="today-heatmap-panel"
      action={
        <Link
          href="/activity"
          className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
        >
          <span>Open activity</span>
          <ArrowRight aria-hidden="true" className="size-3" />
        </Link>
      }
    >
      <div className="space-y-2.5">
        <HeatmapView
          grid={trailingGrid}
          mode="combined"
          interactive={false}
          data-testid="today-heatmap-grid"
        />
        {activity.events.length === 0 ? (
          <p className="font-mono text-xs text-muted">
            <span className="text-accent">$ </span>no activity yet. solve one, push one, or log one.
          </p>
        ) : null}
      </div>
    </Panel>
  );

  // Server-rendered Streak card inside the Up next rail (0 KB added client JS).
  const streakSlot = (
    <Panel
      title="Streak"
      data-testid="today-streak-panel"
      action={
        <Link
          href="/activity"
          className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
        >
          <span>Log</span>
          <ArrowRight aria-hidden="true" className="size-3" />
        </Link>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame
              aria-hidden="true"
              className={
                activity.streak.currentStreak > 0 ? "size-5 text-orange" : "size-5 text-muted"
              }
            />
            <span
              data-testid="today-streak-count"
              className="font-mono text-lg font-bold text-text tabular"
            >
              {String(activity.streak.currentStreak)}d
            </span>
            <span className="font-mono text-xs text-muted tabular">
              best {String(activity.streak.longestStreak)}d
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {activity.streak.atRisk ? (
              <Badge tone="warning" data-testid="today-streak-at-risk">
                <AlertTriangle aria-hidden="true" className="size-3" />
                <span>At risk</span>
              </Badge>
            ) : null}
            {activity.streak.examModeActive ? (
              <Badge tone="warning" data-testid="today-streak-exam">
                <GraduationCap aria-hidden="true" className="size-3" />
                <span>Exam mode on</span>
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs tabular">
          <span className="text-muted">
            Today:{" "}
            <span className="font-semibold text-text">{String(activity.streak.todayPoints)}</span>{" "}
            {activity.streak.todayPoints === 1 ? "pt" : "pts"}
          </span>
          <span
            data-testid="today-freezes-left"
            className="inline-flex items-center gap-1 text-muted"
          >
            <Snowflake aria-hidden="true" className="size-3.5 text-info" />
            <span>
              {String(activity.streak.freezesLeftThisMonth)}/
              {String(ACTIVITY_CONFIG.freezesPerMonth)} freezes left
            </span>
          </span>
        </div>
      </div>
    </Panel>
  );

  const githubStatusLabel = !profile?.github_username
    ? "gh unset"
    : activity.githubSync?.status === "error"
      ? "gh unavailable"
      : activity.githubSync?.lastSuccessAt
        ? "gh ok"
        : "gh pending";

  return (
    <TodayDashboard
      contests={contests}
      upcomingDeadlines={upcomingDeadlines}
      initialUpsolveItems={upsolveItems}
      initialTrio={trio}
      timezone={timezone}
      cfHandle={profile?.cf_handle ?? null}
      renderedAtMs={now.getTime()}
      cockpitDensity={profile?.cockpit_density ?? false}
      githubStatusLabel={githubStatusLabel}
      heatmapSlot={heatmapSlot}
      streakSlot={streakSlot}
    />
  );
}
