import * as React from "react";
import { BottomTabBar } from "@/components/shell/bottom-tab-bar";
import { IconRail } from "@/components/shell/icon-rail";
import { SourceStatusBanner } from "@/components/shell/source-status-banner";
import { TopBar } from "@/components/shell/top-bar";

export interface AppShellProps {
  initialPinned?: boolean;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  children: React.ReactNode;
}

export function AppShell({
  initialPinned = false,
  displayName,
  email,
  avatarUrl,
  children,
}: AppShellProps) {
  return (
    <div className="flex min-h-dvh bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:border focus:border-accent focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-text"
      >
        Skip to main content
      </a>

      <IconRail
        initialPinned={initialPinned}
        displayName={displayName}
        email={email}
        avatarUrl={avatarUrl}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar displayName={displayName} email={email} avatarUrl={avatarUrl} />
        <SourceStatusBanner />

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 pt-4 pb-20 outline-none md:px-6 md:pb-6"
        >
          {children}
        </main>
      </div>

      <BottomTabBar />
    </div>
  );
}
