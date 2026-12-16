import * as React from "react";
import { GraduationCap } from "lucide-react";
import Link from "next/link";
import { BottomTabBar } from "@/components/shell/bottom-tab-bar";
import { IconRail } from "@/components/shell/icon-rail";
import { SourceStatusBanner } from "@/components/shell/source-status-banner";
import { TopBar } from "@/components/shell/top-bar";
import type { SidebarStreakBadge } from "@/lib/db/activity";

export interface AppShellProps {
  initialPinned?: boolean;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  streakBadge?: SidebarStreakBadge;
  children: React.ReactNode;
}

export function AppShell({
  initialPinned = false,
  displayName,
  email,
  avatarUrl,
  streakBadge,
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
        streakBadge={streakBadge}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar displayName={displayName} email={email} avatarUrl={avatarUrl} />
        {streakBadge?.examModeActive ? (
          <div
            role="status"
            data-testid="exam-mode-banner"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/40 bg-warning/10 px-4 py-1.5 text-xs text-warning"
          >
            <span className="inline-flex items-center gap-2 font-mono font-medium">
              <GraduationCap aria-hidden="true" className="size-3.5 shrink-0" />
              <span>Exam mode on — streak paused (auto-ends after 60 days)</span>
            </span>
            <Link
              href="/activity#protections"
              className="font-mono text-xs underline underline-offset-2 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              Manage
            </Link>
          </div>
        ) : null}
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
