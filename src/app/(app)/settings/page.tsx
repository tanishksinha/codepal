import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { AccountEmailState } from "@/components/features/settings/notifications-panel";
import { SettingsPanel } from "@/components/features/settings/settings-panel";
import { getClientEnv } from "@/env/client";
import { isDeliverableAccountEmail, maskEmailAddress } from "@/lib/crypto/secretbox";
import { getOrCreateIcsToken } from "@/lib/db/queries";
import { getOrDefaultNotificationPrefs, getUserNotificationChannels } from "@/lib/db/reminders";
import { getChannelAvailability } from "@/lib/notify";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/");

  const [{ data: profile }, token, channels, prefs] = await Promise.all([
    supabase
      .from("profiles")
      .select("show_trio_tags, timezone, github_username, cockpit_density")
      .eq("id", user.id)
      .maybeSingle(),
    getOrCreateIcsToken(user.id),
    getUserNotificationChannels(supabase, user.id),
    getOrDefaultNotificationPrefs(supabase, user.id),
  ]);

  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const feedUrl = `${siteUrl}/api/ics/${token}.ics`;
  const availability = getChannelAvailability();

  const emailCheck = isDeliverableAccountEmail(user.email);
  const accountEmailState: AccountEmailState =
    emailCheck.ok && user.email
      ? { status: "deliverable", maskedEmail: maskEmailAddress(user.email) }
      : { status: emailCheck.ok ? "missing" : emailCheck.reason };

  return (
    <SettingsPanel
      initialShowTrioTags={profile?.show_trio_tags ?? false}
      initialFeedUrl={feedUrl}
      initialChannels={channels}
      initialPrefs={prefs}
      availability={availability}
      accountEmailState={accountEmailState}
      timezone={profile?.timezone ?? "Asia/Kolkata"}
      initialGithubUsername={profile?.github_username ?? null}
      initialCockpitDensity={profile?.cockpit_density ?? false}
    />
  );
}
