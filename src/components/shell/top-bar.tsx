"use client";

import { usePathname } from "next/navigation";
import { resolvePageTitle } from "@/components/shell/nav-items";
import { UserMenu } from "@/components/shell/user-menu";

export interface TopBarProps {
  displayName: string;
  email: string;
  avatarUrl?: string | null;
}

export function TopBar({ displayName, email, avatarUrl }: TopBarProps) {
  const pathname = usePathname();
  const pageTitle = resolvePageTitle(pathname);

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface px-4">
      <div className="flex items-center gap-3">
        <h1 className="text-md font-semibold tracking-tight text-text">{pageTitle}</h1>
      </div>

      <div className="flex items-center gap-3">
        {/* Reserved slots for sync status and Ctrl+K palette trigger (added in their phases). */}
        <div
          aria-hidden="true"
          data-slot="topbar-reserved"
          className="flex min-h-8 items-center gap-2"
        />

        {/* On <768px the left icon rail is hidden, so the account menu lives in the top bar. */}
        <UserMenu
          displayName={displayName}
          email={email}
          avatarUrl={avatarUrl}
          className="md:hidden"
        />
      </div>
    </header>
  );
}
