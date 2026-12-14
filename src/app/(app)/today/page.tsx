import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TodayDashboard } from "@/components/features/today/today-dashboard";
import { getUpcomingContests, getUpsolveItemsView } from "@/lib/db/queries";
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
  const [{ data: profile }, contests, upsolveItems] = await Promise.all([
    supabase.from("profiles").select("timezone, cf_handle").eq("id", user.id).maybeSingle(),
    getUpcomingContests(supabase),
    getUpsolveItemsView(supabase, user.id, now),
  ]);

  return (
    <TodayDashboard
      contests={contests}
      initialUpsolveItems={upsolveItems}
      timezone={profile?.timezone ?? "Asia/Kolkata"}
      cfHandle={profile?.cf_handle ?? null}
      renderedAtMs={now.getTime()}
    />
  );
}
