"use client";

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { useSyncStatus } from "@/components/providers/sync-provider";
import { Button } from "@/components/ui/button";
import { formatSyncedAgo } from "@/lib/contests/format";
import { cn } from "@/lib/utils";

export function SyncStatusControl() {
  const { syncState, isOffline, justCompleted, cooldownSeconds, triggerManualSync } =
    useSyncStatus();
  const [now, setNow] = React.useState<Date>(() => new Date());

  React.useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => {
      window.clearInterval(id);
    };
  }, []);

  const isRunning = syncState.status === "running";
  const label = isOffline
    ? "offline"
    : isRunning
      ? (syncState.progressLine ?? "syncing …")
      : formatSyncedAgo(syncState.lastSyncedAt ?? syncState.lastSuccessAt, now);

  return (
    <div className="flex items-center gap-2">
      <span
        aria-live="polite"
        data-testid="sync-status-label"
        className={cn(
          "hidden font-mono text-xs text-muted tabular transition-colors sm:inline",
          justCompleted && "text-success",
          isOffline && "text-warning",
        )}
      >
        {label}
      </span>

      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={isRunning || isOffline || cooldownSeconds > 0}
        onClick={() => {
          void triggerManualSync();
        }}
      >
        <RefreshCw
          aria-hidden="true"
          className={cn("size-3.5", isRunning && "animate-spin motion-reduce:animate-none")}
        />
        <span>
          {isRunning
            ? "Syncing"
            : cooldownSeconds > 0
              ? `Wait ${String(cooldownSeconds)}s`
              : "Sync now"}
        </span>
      </Button>
    </div>
  );
}
