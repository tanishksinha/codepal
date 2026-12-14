"use client";

import Link from "next/link";
import { AlertTriangle, RotateCw, WifiOff } from "lucide-react";
import { useSyncStatus } from "@/components/providers/sync-provider";
import { Button } from "@/components/ui/button";
import { formatSourceBanner } from "@/lib/upsolve";

export function SourceStatusBanner() {
  const { syncState, timezone, isOffline, triggerManualSync, cooldownSeconds } = useSyncStatus();

  const showError = syncState.status === "error" || syncState.lastError !== null;
  if (!isOffline && !showError) return null;

  if (!isOffline && syncState.lastError === "handle_not_found") {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="source-error-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/50 bg-surface-2 px-4 py-2 text-xs text-text md:px-6"
      >
        <div className="flex items-center gap-2">
          <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-warning" />
          <span>
            Codeforces handle not found. Showing cached data until you update your handle.
          </span>
        </div>
        <Button asChild size="sm" variant="secondary">
          <Link href="/onboarding">Update handle</Link>
        </Button>
      </div>
    );
  }

  const message = formatSourceBanner(syncState.lastSuccessAt, timezone);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="source-error-banner"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/50 bg-surface-2 px-4 py-2 text-xs text-text md:px-6"
    >
      <div className="flex items-center gap-2">
        {isOffline ? (
          <WifiOff aria-hidden="true" className="size-4 shrink-0 text-warning" />
        ) : (
          <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-warning" />
        )}
        <span className="font-mono">{message}</span>
      </div>

      {!isOffline ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={cooldownSeconds > 0}
          onClick={() => {
            void triggerManualSync();
          }}
        >
          <RotateCw aria-hidden="true" className="size-3.5" />
          <span>Retry</span>
        </Button>
      ) : null}
    </div>
  );
}
