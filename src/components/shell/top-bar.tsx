"use client";

import { usePathname } from "next/navigation";
import { resolvePageTitle } from "@/components/shell/nav-items";
import { SyncStatusControl } from "@/components/shell/sync-status-control";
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
        <div data-slot="topbar-reserved" className="flex min-h-8 items-center gap-2">
          <SyncStatusControl />
        </div>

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
