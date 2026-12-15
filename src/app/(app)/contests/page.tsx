import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ContestRadar } from "@/components/features/contests/contest-radar";
import { getClientEnv } from "@/env/client";
import { getOrCreateIcsToken, getUpcomingContests } from "@/lib/db/queries";
import { getOrDefaultNotificationPrefs, getUserContestReminderOverrides } from "@/lib/db/reminders";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Contests",
};

export default async function ContestsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/");

  const [{ data: profile }, contests, token, prefs, reminderOverrides] = await Promise.all([
    supabase.from("profiles").select("timezone").eq("id", user.id).maybeSingle(),
    getUpcomingContests(supabase),
    getOrCreateIcsToken(user.id),
    getOrDefaultNotificationPrefs(supabase, user.id),
    getUserContestReminderOverrides(supabase, user.id),
  ]);

  const timezone = profile?.timezone ?? "Asia/Kolkata";
  const env = getClientEnv();
  const feedUrl = `${env.NEXT_PUBLIC_SITE_URL}/api/ics/${token}.ics`;

  return (
    <ContestRadar
      contests={contests}
      timezone={timezone}
      feedUrl={feedUrl}
      masterContestRemindersEnabled={prefs.contestRemindersEnabled}
      initialReminderOverrides={reminderOverrides}
    />
  );
}
