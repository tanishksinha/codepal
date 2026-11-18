"use client";

import * as React from "react";
import { Pin, PinOff } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BRAND } from "@/config/brand";
import { PRIMARY_NAV_ITEMS } from "@/components/shell/nav-items";
import { UserMenu } from "@/components/shell/user-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface IconRailProps {
  initialPinned?: boolean;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
}

export function IconRail({ initialPinned = false, displayName, email, avatarUrl }: IconRailProps) {
  const pathname = usePathname();
  const [pinned, setPinned] = React.useState(initialPinned);
  const [hovered, setHovered] = React.useState(false);
  const expanded = pinned || hovered;

  const togglePin = () => {
    const next = !pinned;
    setPinned(next);
    document.cookie = `cockpit_rail_pinned=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  };

  return (
    <TooltipProvider delayDuration={150}>
      <div className={cn("relative hidden shrink-0 md:block", pinned ? "w-50" : "w-14")}>
        <aside
          aria-label="Sidebar"
          onMouseEnter={() => {
            setHovered(true);
          }}
          onMouseLeave={() => {
            setHovered(false);
          }}
          className={cn(
            "fixed inset-y-0 left-0 z-30 flex flex-col justify-between border-r border-border bg-surface transition-[width] duration-150",
            expanded ? "w-50" : "w-14",
          )}
        >
          <div>
            {/* Brand header */}
            <div className="flex h-12 items-center justify-between border-b border-border px-3">
              <Link
                href="/today"
                aria-label={`${BRAND.name} home`}
                className="flex items-center gap-2 rounded-sm px-1 py-1 font-mono text-base font-bold text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                <span aria-hidden="true" className="inline-flex items-center">
                  <span className="text-accent">&gt;</span>
                  <span className="animate-caret text-accent">_</span>
                </span>
                {expanded ? (
                  <span className="truncate font-sans text-sm font-semibold tracking-tight text-text">
                    {BRAND.name}
                  </span>
                ) : null}
              </Link>

              {expanded ? (
                <button
                  type="button"
                  onClick={togglePin}
                  aria-label={pinned ? "Unpin sidebar" : "Pin sidebar"}
                  aria-pressed={pinned}
                  className="inline-flex size-7 items-center justify-center rounded-sm text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {pinned ? (
                    <PinOff aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Pin aria-hidden="true" className="size-3.5" />
                  )}
                </button>
              ) : null}
            </div>

            {/* Primary navigation */}
            <nav aria-label="Primary navigation" className="p-2">
              <ul className="space-y-1">
                {PRIMARY_NAV_ITEMS.map((item) => {
                  const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  const Icon = item.icon;

                  const linkNode = (
                    <Link
                      href={item.href}
                      aria-current={isActive ? "page" : undefined}
                      aria-label={expanded ? undefined : item.label}
                      className={cn(
                        "relative flex min-h-10 items-center gap-3 rounded-md px-2.5 py-2 text-sm transition-colors",
                        isActive
                          ? "bg-surface-2 font-semibold text-text before:absolute before:inset-y-1.5 before:left-0 before:w-1 before:rounded-full before:bg-accent"
                          : "text-muted hover:bg-surface-2 hover:text-text",
                        !expanded && "justify-center px-0",
                      )}
                    >
                      <Icon
                        aria-hidden="true"
                        className={cn("size-4 shrink-0", isActive ? "text-accent" : "text-current")}
                      />
                      {expanded ? <span className="truncate">{item.label}</span> : null}
                    </Link>
                  );

                  return (
                    <li key={item.href}>
                      {expanded ? (
                        linkNode
                      ) : (
                        <Tooltip>
                          <TooltipTrigger asChild>{linkNode}</TooltipTrigger>
                          <TooltipContent side="right">{item.label}</TooltipContent>
                        </Tooltip>
                      )}
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          {/* Bottom slot: reserved space for streak status (Phase 5) + account menu */}
          <div className="border-t border-border p-2">
            <div aria-hidden="true" data-slot="rail-streak-reserved" className="min-h-6" />
            <UserMenu
              displayName={displayName}
              email={email}
              avatarUrl={avatarUrl}
              expanded={expanded}
            />
          </div>
        </aside>
      </div>
    </TooltipProvider>
  );
}
