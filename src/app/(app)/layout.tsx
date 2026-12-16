import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppProviders } from "@/components/providers/sync-provider";
import { AppShell } from "@/components/shell/app-shell";
import { getUserStreakBadge } from "@/lib/db/activity";
import { getCfSyncState } from "@/lib/db/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatSyncProgressLine, parseSyncCursor } from "@/lib/sync/state-machine";

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  const [{ data: profile }, syncState] = await Promise.all([
    supabase
      .from("profiles")
      .select("display_name, timezone, cf_handle, onboarding_done")
      .eq("id", user.id)
      .maybeSingle(),
    getCfSyncState(supabase, user.id),
  ]);

  if (profile && !profile.onboarding_done) {
    redirect("/onboarding");
  }

  const meta = user.user_metadata as Record<string, unknown> | undefined;
  const metaName =
    typeof meta?.full_name === "string"
      ? meta.full_name
      : typeof meta?.name === "string"
        ? meta.name
        : typeof meta?.user_name === "string"
          ? meta.user_name
          : "";
  const avatarUrl = typeof meta?.avatar_url === "string" ? meta.avatar_url : null;

  const displayName = profile?.display_name || metaName || user.email || "User";
  const email = user.email ?? "";
  const timezone = profile?.timezone ?? "Asia/Kolkata";
  const cfHandle = profile?.cf_handle ?? null;
  const streakBadge = await getUserStreakBadge(supabase, user.id, timezone);

  const parsedCursor = parseSyncCursor(syncState?.cursor);
  const initialSyncState = {
    status: syncState?.status ?? ("idle" as const),
    lastSyncedAt: syncState?.lastSyncedAt ?? null,
    lastSuccessAt: syncState?.lastSuccessAt ?? null,
    lastError: syncState?.lastError ?? null,
    progressLine: parsedCursor ? formatSyncProgressLine(parsedCursor) : null,
  };

  const cookieStore = await cookies();
  const initialPinned = cookieStore.get("cockpit_rail_pinned")?.value === "1";

  return (
    <AppProviders initialSyncState={initialSyncState} timezone={timezone} cfHandle={cfHandle}>
      <AppShell
        initialPinned={initialPinned}
        displayName={displayName}
        email={email}
        avatarUrl={avatarUrl}
        streakBadge={streakBadge}
      >
        {children}
      </AppShell>
    </AppProviders>
  );
}
