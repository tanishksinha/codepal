"use client";

import * as React from "react";
import { AlertTriangle, Calendar, Clock, History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { getDeadlineChipState } from "@/lib/hackathons/deadlines";

export interface DeadlineCountdownChipProps {
  dueAtIso: string;
  prefix?: string;
  className?: string;
}

/**
 * Live hackathon deadline countdown chip (SPEC §§8.4 & 11).
 * Always pairs an icon + words with token color (never color alone).
 * Ticks only while the browser tab is visible.
 * Kept intentionally lightweight so `/today` Up next rail stays well under the 200 KB JS budget.
 */
export function DeadlineCountdownChip({ dueAtIso, prefix, className }: DeadlineCountdownChipProps) {
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  React.useEffect(() => {
    let intervalId: number | null = null;

    const startTicking = () => {
      if (intervalId !== null) return;
      setNowMs(Date.now());
      intervalId = window.setInterval(() => {
        setNowMs(Date.now());
      }, 30_000);
    };

    const stopTicking = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        startTicking();
      } else {
        stopTicking();
      }
    };

    handleVisibility();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stopTicking();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [dueAtIso]);

  const state = getDeadlineChipState(dueAtIso, new Date(nowMs));
  const Icon =
    state.icon === "alert"
      ? AlertTriangle
      : state.icon === "clock"
        ? Clock
        : state.icon === "history"
          ? History
          : Calendar;

  return (
    <Badge tone={state.tone} className={className} data-deadline-urgency={state.urgency}>
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span>{prefix ? `${prefix}: ${state.label}` : state.label}</span>
    </Badge>
  );
}
