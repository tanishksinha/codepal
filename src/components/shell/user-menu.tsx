"use client";

import * as React from "react";
import { LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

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
  const initials = getInitials(displayName, email);
  const label = displayName.trim() || email.trim() || "Account";

  return (
    <div className={cn("flex items-center", className)}>
      <form ref={formRef} action="/auth/signout" method="POST" className="hidden" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              "flex min-h-11 items-center gap-2.5 rounded-md border border-transparent p-1.5 text-left text-sm text-text transition-colors hover:border-border hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
              expanded ? "w-full px-2" : "justify-center",
            )}
          >
            <span className="sr-only">Account menu for {label} </span>
            <Avatar>
              {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
            {expanded ? (
              <span className="truncate font-mono text-xs text-text">{label}</span>
            ) : null}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={8}>
          <DropdownMenuLabel className="max-w-52 truncate">
            <div className="truncate font-medium text-text">{label}</div>
            {email && email !== label ? (
              <div className="truncate font-mono text-xs text-muted">{email}</div>
            ) : null}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/settings">
              <Settings aria-hidden="true" />
              <span>Settings</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              formRef.current?.requestSubmit();
            }}
          >
            <LogOut aria-hidden="true" />
            <span>Sign out</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
