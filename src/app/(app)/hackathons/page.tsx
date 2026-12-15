import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HackathonsWorkspace } from "@/components/features/hackathons/hackathons-workspace";
import {
  getDiscoverOpportunities,
  getInitialOpportunitySourceStatuses,
  getUserHackathonBoardData,
} from "@/lib/db/hackathons";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Hackathons",
};

export default async function HackathonsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/");

  const [{ data: profile }, board, opportunities, sources] = await Promise.all([
    supabase.from("profiles").select("timezone").eq("id", user.id).maybeSingle(),
    getUserHackathonBoardData(supabase, user.id),
    getDiscoverOpportunities(supabase),
    getInitialOpportunitySourceStatuses(),
  ]);

  return (
    <HackathonsWorkspace
      initialActiveCards={board.activeCards}
      initialArchivedCards={board.archivedCards}
      initialTemplates={board.templates}
      initialOpportunities={opportunities}
      initialSources={sources}
      timezone={profile?.timezone ?? "Asia/Kolkata"}
    />
  );
}
