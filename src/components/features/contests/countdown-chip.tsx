"use client";

import * as React from "react";
import { Clock, Flame, Radio } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatCountdown, getContestUrgency } from "@/lib/contests/format";

export interface CountdownChipProps {
  startTimeIso: string;
  className?: string;
}

/**
 * Live countdown chip (SPEC sections 8.1 & 11).
 * Tabular digits; ticks once per second ONLY while the browser tab is visible.
 * Always pairs an icon + text label with token color (never color alone).
 */
export function CountdownChip({ startTimeIso, className }: CountdownChipProps) {
  const targetMs = React.useMemo(() => new Date(startTimeIso).getTime(), [startTimeIso]);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  React.useEffect(() => {
    let intervalId: number | null = null;

    const startTicking = () => {
      if (intervalId !== null) return;
      setNowMs(Date.now());
      intervalId = window.setInterval(() => {
        setNowMs(Date.now());
      }, 1000);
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
  }, [targetMs]);

  const diffMs = targetMs - nowMs;
  const urgency = getContestUrgency(diffMs);

  if (urgency === "live") {
    return (
      <Badge tone="success" className={className} data-urgency="live">
        <Radio aria-hidden="true" className="size-3" />
        <span>Live now</span>
      </Badge>
    );
  }

  const label = formatCountdown(diffMs);

  if (urgency === "imminent") {
    return (
      <Badge tone="danger" className={className} data-urgency="imminent">
        <Flame aria-hidden="true" className="size-3" />
        <span>Starts in {label}</span>
      </Badge>
    );
  }

  if (urgency === "soon") {
    return (
      <Badge tone="warning" className={className} data-urgency="soon">
        <Clock aria-hidden="true" className="size-3" />
        <span>In {label}</span>
      </Badge>
    );
  }

  return (
    <Badge tone="neutral" className={className} data-urgency="normal">
      <Clock aria-hidden="true" className="size-3" />
      <span>In {label}</span>
    </Badge>
  );
}
