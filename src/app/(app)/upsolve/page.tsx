import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { UpsolveQueue } from "@/components/features/upsolve/upsolve-queue";
import { getUpsolveItemsView } from "@/lib/db/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Upsolve",
};

export default async function UpsolvePage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/");

  const [{ data: profile }, items] = await Promise.all([
    supabase
      .from("profiles")
      .select("cf_handle, upsolve_visible_cap")
      .eq("id", user.id)
      .maybeSingle(),
    getUpsolveItemsView(supabase, user.id),
  ]);

  return (
    <UpsolveQueue
      initialItems={items}
      visibleCap={profile?.upsolve_visible_cap ?? 10}
      cfHandle={profile?.cf_handle ?? null}
    />
  );
}
