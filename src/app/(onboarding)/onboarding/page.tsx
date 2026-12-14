import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingFlow } from "@/components/features/onboarding/onboarding-flow";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Onboarding",
};

export default async function OnboardingPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("cf_handle, github_username, timezone, onboarding_done")
    .eq("id", user.id)
    .maybeSingle();

  const meta = user.user_metadata as Record<string, unknown> | undefined;
  const provider =
    typeof user.app_metadata.provider === "string" ? user.app_metadata.provider : "OAuth";
  const githubFromMeta =
    provider === "github" && typeof meta?.user_name === "string" ? meta.user_name : "";

  return (
    <OnboardingFlow
      providerName={provider === "github" ? "GitHub" : provider === "google" ? "Google" : "Account"}
      initialCfHandle={profile?.cf_handle ?? ""}
      initialGithubUsername={profile?.github_username ?? githubFromMeta}
      initialTimezone={profile?.timezone ?? "Asia/Kolkata"}
    />
  );
}
