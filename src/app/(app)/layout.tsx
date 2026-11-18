import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, timezone")
    .eq("id", user.id)
    .maybeSingle();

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

  const cookieStore = await cookies();
  const initialPinned = cookieStore.get("cockpit_rail_pinned")?.value === "1";

  return (
    <AppShell
      initialPinned={initialPinned}
      displayName={displayName}
      email={email}
      avatarUrl={avatarUrl}
    >
      {children}
    </AppShell>
  );
}
