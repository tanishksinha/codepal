"use client";

import * as React from "react";
import { ManualLogForm } from "@/components/features/activity/manual-log-panel";
import { useSyncStatus } from "@/components/providers/sync-provider";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { localDay } from "@/lib/activity/day";

export interface LogActivityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Lazy-loaded from CommandProvider only when the user invokes "Log activity" from Ctrl+K.
 * Never imported eagerly on /today.
 */
export function LogActivityDialog({ open, onOpenChange }: LogActivityDialogProps) {
  const { timezone } = useSyncStatus();
  const [today] = React.useState(() => localDay(Date.now(), timezone));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-label="Log manual activity"
        data-testid="log-activity-dialog"
        className="max-w-md border border-border-strong bg-surface p-5"
      >
        <DialogTitle className="text-md font-semibold text-text">Log activity</DialogTitle>
        <DialogDescription className="mt-1 text-xs text-muted">
          Record study, exam prep, project work, or reading (1 to 3 points).
        </DialogDescription>
        <div className="mt-4">
          <ManualLogForm
            defaultDay={today}
            maxDay={today}
            idPrefix="palette-log"
            onSuccess={() => {
              onOpenChange(false);
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
