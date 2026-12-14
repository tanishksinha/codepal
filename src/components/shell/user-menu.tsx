"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";

const loadUserMenuDropdown = () => import("@/components/shell/user-menu-dropdown");

const LazyUserMenuDropdown = dynamic(() => loadUserMenuDropdown().then((m) => m.UserMenuDropdown), {
  ssr: false,
});

export interface UserMenuProps {
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  expanded?: boolean;
  className?: string;
}

function getInitials(displayName: string, email: string): string {
  const source = displayName.trim() || email.trim() || "U";
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2 && parts[0]?.[0] && parts[1]?.[0]) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function UserMenu({
  displayName,
  email,
  avatarUrl,
  expanded = false,
  className,
}: UserMenuProps) {
  const formRef = React.useRef<HTMLFormElement>(null);
  const [activated, setActivated] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [imgFailed, setImgFailed] = React.useState(false);

  const initials = getInitials(displayName, email);
  const label = displayName.trim() || email.trim() || "Account";

  const triggerButton = (
    <button
      type="button"
      onMouseEnter={() => {
        void loadUserMenuDropdown();
      }}
      onFocus={() => {
        void loadUserMenuDropdown();
      }}
      onClick={() => {
        if (!activated) {
          setActivated(true);
          setOpen(true);
        }
      }}
      aria-haspopup="menu"
      aria-expanded={open}
      className={cn(
        "flex min-h-11 items-center gap-2.5 rounded-md border border-transparent p-1.5 text-left text-sm text-text transition-colors hover:border-border hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
        expanded ? "w-full px-2" : "justify-center",
      )}
    >
      <span className="sr-only">Account menu for {label} </span>
      <span className="relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-2 font-mono text-xs font-medium text-text">
        {avatarUrl && !imgFailed ? (
          // eslint-disable-next-line @next/next/no-img-element -- external OAuth avatar URLs vary by provider
          <img
            src={avatarUrl}
            alt=""
            onError={() => {
              setImgFailed(true);
            }}
            className="aspect-square size-full object-cover"
          />
        ) : (
          <span>{initials}</span>
        )}
      </span>
      {expanded ? <span className="truncate font-mono text-xs text-text">{label}</span> : null}
    </button>
  );

  return (
    <div className={cn("flex items-center", className)}>
      <form ref={formRef} action="/auth/signout" method="POST" className="hidden" />
      {activated ? (
        <LazyUserMenuDropdown
          open={open}
          onOpenChange={setOpen}
          label={label}
          email={email}
          onSignOut={() => {
            formRef.current?.requestSubmit();
          }}
          trigger={triggerButton}
        />
      ) : (
        triggerButton
      )}
    </div>
  );
}
