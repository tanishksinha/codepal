import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SettingsPanel } from "@/components/features/settings/settings-panel";
import { getClientEnv } from "@/env/client";
import { getOrCreateIcsToken } from "@/lib/db/queries";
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

  const [{ data: profile }, token] = await Promise.all([
    supabase.from("profiles").select("show_trio_tags").eq("id", user.id).maybeSingle(),
    getOrCreateIcsToken(user.id),
  ]);

  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const feedUrl = `${siteUrl}/api/ics/${token}.ics`;

  return (
    <SettingsPanel
      initialShowTrioTags={profile?.show_trio_tags ?? false}
      initialFeedUrl={feedUrl}
    />
  );
}
