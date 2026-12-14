"use client";

import { Keyboard, Search } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCommandCenter } from "@/components/providers/command-provider";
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
  const { setPaletteOpen, setShortcutsOpen, preloadOverlays } = useCommandCenter();

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface px-4">
      <div className="flex items-center gap-3">
        <h1 className="text-md font-semibold tracking-tight text-text">{pageTitle}</h1>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <div data-slot="topbar-reserved" className="flex min-h-8 items-center gap-2">
          <SyncStatusControl />

          {/* Desktop Ctrl+K trigger */}
          <button
            type="button"
            onMouseEnter={preloadOverlays}
            onFocus={preloadOverlays}
            onClick={() => {
              preloadOverlays();
              setPaletteOpen(true);
            }}
            data-testid="topbar-palette-trigger"
            className="hidden min-h-8 items-center gap-2 rounded-md border border-border bg-bg px-2.5 py-1 font-mono text-xs text-muted transition-colors hover:border-border-strong hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus md:inline-flex"
          >
            <Search aria-hidden="true" className="size-3.5" />
            <span>Search</span>
            <span className="sr-only"> — open command palette</span>
            <kbd
              aria-hidden="true"
              className="rounded-sm border border-border bg-surface px-1 py-0.25 text-xs text-accent"
            >
              Ctrl+K
            </kbd>
          </button>

          {/* Mobile (<768px) 44x44 search button (SPEC section 10) */}
          <button
            type="button"
            onClick={() => {
              preloadOverlays();
              setPaletteOpen(true);
            }}
            data-testid="topbar-mobile-search"
            aria-label="Open command palette"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus md:hidden"
          >
            <Search aria-hidden="true" className="size-4" />
          </button>

          {/* Shortcut help sheet trigger (?) */}
          <button
            type="button"
            onMouseEnter={preloadOverlays}
            onFocus={preloadOverlays}
            onClick={() => {
              preloadOverlays();
              setShortcutsOpen(true);
            }}
            data-testid="topbar-shortcuts-trigger"
            aria-label="Keyboard shortcuts"
            className="hidden min-h-8 min-w-8 items-center justify-center rounded-md border border-border bg-bg font-mono text-xs text-muted transition-colors hover:border-border-strong hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus md:inline-flex"
          >
            <Keyboard aria-hidden="true" className="size-3.5" />
          </button>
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
