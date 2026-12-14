import { redirect } from "next/navigation";
import { BRAND } from "@/config/brand";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function OnboardingLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/");
  }

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text">
      <header className="flex h-12 items-center justify-between border-b border-border bg-surface px-4 md:px-6">
        <div className="flex items-center gap-2 font-mono text-sm font-semibold text-text">
          <span className="text-accent" aria-hidden="true">
            {BRAND.mark}
          </span>
          <span>{BRAND.name}</span>
        </div>
        <span className="font-mono text-xs text-muted">Setup</span>
      </header>

      <main
        id="main-content"
        className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-8"
      >
        {children}
      </main>
    </div>
  );
}
