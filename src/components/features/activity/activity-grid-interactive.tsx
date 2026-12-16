"use client";

import * as React from "react";

/**
 * Lightweight client wrapper used ONLY on /activity (never on /today).
 * Adds arrow-key keyboard navigation across server-rendered `[data-heatmap-cell]` links.
 */
export function ActivityGridKeyboardNav({ children }: { children: React.ReactNode }) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.dataset.heatmapCell !== "true") {
        return;
      }

      const week = Number.parseInt(target.dataset.week ?? "", 10);
      const dow = Number.parseInt(target.dataset.dow ?? "", 10);
      if (!Number.isFinite(week) || !Number.isFinite(dow)) return;

      let nextWeek = week;
      let nextDow = dow;

      if (event.key === "ArrowLeft") nextWeek -= 1;
      else if (event.key === "ArrowRight") nextWeek += 1;
      else if (event.key === "ArrowUp") nextDow -= 1;
      else if (event.key === "ArrowDown") nextDow += 1;
      else return;

      if (nextDow < 0) {
        nextDow = 6;
        nextWeek -= 1;
      } else if (nextDow > 6) {
        nextDow = 0;
        nextWeek += 1;
      }

      const nextEl = container.querySelector<HTMLElement>(
        `[data-heatmap-cell="true"][data-week="${String(nextWeek)}"][data-dow="${String(nextDow)}"]`,
      );
      if (nextEl) {
        event.preventDefault();
        nextEl.focus();
      }
    };

    container.addEventListener("keydown", handleKeyDown);
    return () => {
      container.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return <div ref={containerRef}>{children}</div>;
}
