import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TodayDashboard } from "@/components/features/today/today-dashboard";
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
    .select("timezone, cf_handle")
    .eq("id", user.id)
    .maybeSingle();

  const timezone = profile?.timezone ?? "Asia/Kolkata";

  const [contests, upsolveItems, trio, upcomingDeadlines] = await Promise.all([
    getUpcomingContests(supabase),
    getUpsolveItemsView(supabase, user.id, now),
    getOrCreateTodayTrio(user.id, timezone, now),
    getUpcomingHackathonDeadlines(supabase, user.id, 3, now),
  ]);

  return (
    <TodayDashboard
      contests={contests}
      upcomingDeadlines={upcomingDeadlines}
      initialUpsolveItems={upsolveItems}
      initialTrio={trio}
      timezone={timezone}
      cfHandle={profile?.cf_handle ?? null}
      renderedAtMs={now.getTime()}
    />
  );
}
