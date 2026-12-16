import Link from "next/link";
import type { HeatmapCell, HeatmapGrid } from "@/lib/activity";
import { cn } from "@/lib/utils";

export type HeatmapViewMode = "combined" | "source";

export interface HeatmapViewProps {
  grid: HeatmapGrid;
  mode?: HeatmapViewMode;
  selectedDay?: string | null;
  /** Base query params preserved when clicking a cell (e.g. year & view on /activity). */
  cellHrefBuilder?: (day: string) => string;
  /** Interactive 24x24px cells on /activity (WCAG 2.2 AA target-size); single-SVG overview on /today. */
  interactive?: boolean;
  "data-testid"?: string;
}

const LEVEL_BG_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-heat-0",
  1: "bg-heat-1",
  2: "bg-heat-2",
  3: "bg-heat-3",
  4: "bg-heat-4",
};

const LEVEL_FILL_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "fill-heat-0",
  1: "fill-heat-1",
  2: "fill-heat-2",
  3: "fill-heat-3",
  4: "fill-heat-4",
};

const WEEKDAY_LABELS: readonly (string | null)[] = [null, "Mon", null, "Wed", null, "Fri", null];

function formatShortDay(day: string): string {
  const [y, m, d] = day.split("-").map((v) => Number.parseInt(v, 10));
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function buildCellLabel(cell: HeatmapCell): string {
  const dateText = formatShortDay(cell.day);
  const ptWord = cell.total === 1 ? "point" : "points";
  const parts: string[] = [
    `${dateText}: ${String(cell.total)} ${ptWord} (level ${String(cell.level)})`,
  ];
  const srcParts: string[] = [];
  if (cell.bySource.codeforces > 0) srcParts.push(`CF ${String(cell.bySource.codeforces)}`);
  if (cell.bySource.github > 0) srcParts.push(`GH ${String(cell.bySource.github)}`);
  if (cell.bySource.manual > 0) srcParts.push(`Manual ${String(cell.bySource.manual)}`);
  if (srcParts.length > 0) {
    parts.push(srcParts.join(", "));
  }
  if (cell.protectionKind === "freeze") parts.push("Streak freeze");
  else if (cell.protectionKind === "exam") parts.push("Exam mode");
  else if (cell.protectionKind === "vacation") parts.push("Vacation");
  return parts.join(" — ");
}

function CellVisual({ cell, mode }: { cell: HeatmapCell; mode: HeatmapViewMode }) {
  if (mode === "source" && cell.total > 0) {
    const cfPct = Math.round((cell.bySource.codeforces / cell.total) * 100);
    const ghPct = Math.round((cell.bySource.github / cell.total) * 100);
    const manualPct = Math.max(0, 100 - cfPct - ghPct);
    return (
      <span
        aria-hidden="true"
        className="flex size-full flex-col-reverse overflow-hidden rounded-[2px] bg-heat-0"
      >
        {cell.bySource.codeforces > 0 ? (
          <span
            className="w-full bg-source-cf"
            style={{ height: `${String(Math.max(cfPct, 15))}%` }}
          />
        ) : null}
        {cell.bySource.github > 0 ? (
          <span
            className="w-full bg-source-gh"
            style={{ height: `${String(Math.max(ghPct, 15))}%` }}
          />
        ) : null}
        {cell.bySource.manual > 0 ? (
          <span
            className="w-full bg-source-manual"
            style={{ height: `${String(Math.max(manualPct, 15))}%` }}
          />
        ) : null}
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn("block size-full rounded-[2px]", LEVEL_BG_CLASS[cell.level])}
    />
  );
}

/**
 * Pure Server Component heatmap (zero client JS).
 * Supports both Combined (levels 0..4) and By source (stacked CF/GH/Manual) modes.
 */
export function HeatmapView({
  grid,
  mode = "combined",
  selectedDay = null,
  cellHrefBuilder = (day) => `/activity?day=${encodeURIComponent(day)}`,
  interactive = true,
  "data-testid": testId,
}: HeatmapViewProps) {
  // Lightweight single-SVG rendering for /today's non-interactive 26-week overview:
  // minimizes DOM nodes so /today stays snappy and Ctrl+K opens in <100ms.
  if (!interactive) {
    const step = 16;
    const cellPx = 12;
    const labelLeft = 28;
    const labelTop = 16;
    const svgWidth = labelLeft + grid.weeks.length * step;
    const svgHeight = labelTop + 7 * step;
    const activeCount = grid.weeks
      .flatMap((w) => w.days)
      .filter((c) => c.inRange && c.total > 0).length;

    return (
      <div data-testid={testId ?? "heatmap-view"} className="min-w-0 space-y-3">
        <div
          role="region"
          aria-label="Scrollable activity heatmap"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.1.1 keyboard scrollability for horizontally overflowing heatmap
          tabIndex={0}
          className="overflow-x-auto rounded-sm pb-1 [contain:layout_style_paint] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <svg
            role="img"
            aria-label={`Activity heatmap across ${String(grid.weeks.length)} weeks with ${String(activeCount)} active days`}
            width={svgWidth}
            height={svgHeight}
            viewBox={`0 0 ${String(svgWidth)} ${String(svgHeight)}`}
            className="block shrink-0 font-mono"
          >
            {grid.weeks.map((week, weekIdx) =>
              week.monthLabel ? (
                <text
                  key={`m-${week.startDay}`}
                  x={labelLeft + weekIdx * step}
                  y={10}
                  className="fill-muted text-[10px]"
                >
                  {week.monthLabel}
                </text>
              ) : null,
            )}
            {WEEKDAY_LABELS.map((label, dow) =>
              label ? (
                <text
                  key={label}
                  x={labelLeft - 5}
                  y={labelTop + dow * step + 10}
                  textAnchor="end"
                  className="fill-muted text-[10px]"
                >
                  {label}
                </text>
              ) : null,
            )}
            {grid.weeks.map((week, weekIdx) =>
              week.days.map((cell, dayIdx) => {
                if (!cell.inRange) return null;
                const needsTitle = cell.total > 0 || cell.protectionKind !== null || cell.isToday;
                const strokeClass =
                  cell.protectionKind === "freeze"
                    ? "stroke-info"
                    : cell.protectionKind === "exam" || cell.protectionKind === "vacation"
                      ? "stroke-warning"
                      : cell.isToday
                        ? "stroke-accent"
                        : "stroke-border";
                return (
                  <rect
                    key={cell.day}
                    x={labelLeft + weekIdx * step}
                    y={labelTop + dayIdx * step}
                    width={cellPx}
                    height={cellPx}
                    rx={2}
                    strokeWidth={1}
                    data-heatmap-cell="true"
                    data-day={cell.day}
                    data-level={String(cell.level)}
                    data-total={String(cell.total)}
                    className={cn(LEVEL_FILL_CLASS[cell.level], strokeClass)}
                  >
                    {needsTitle ? <title>{buildCellLabel(cell)}</title> : null}
                  </rect>
                );
              }),
            )}
          </svg>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span>Levels:</span>
            {(
              [
                { level: 0 as const, label: "0" },
                { level: 1 as const, label: "1-2" },
                { level: 2 as const, label: "3-5" },
                { level: 3 as const, label: "6-9" },
                { level: 4 as const, label: "10+" },
              ] as const
            ).map((entry) => (
              <span key={entry.level} className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-block size-3 rounded-[2px] border border-border/60",
                    LEVEL_BG_CLASS[entry.level],
                  )}
                />
                <span>{entry.label}</span>
              </span>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block size-3 rounded-[2px] bg-heat-0 ring-1 ring-info"
              />
              <span>Freeze</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block size-3 rounded-[2px] bg-heat-0 ring-1 ring-warning"
              />
              <span>Exam / Vacation</span>
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Interactive cells use a 24x24px hit area (size-6) with inner padding to satisfy WCAG 2.2 AA SC 2.5.8.
  const cellOuterClass = "size-6 p-1";
  const colWidthClass = "w-6";
  const rowHeightClass = "h-6";
  const gridGapClass = "gap-0";

  return (
    <div data-testid={testId ?? "heatmap-view"} className="min-w-0 space-y-3">
      <div
        role="region"
        aria-label="Scrollable activity heatmap"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WCAG 2.1.1 keyboard scrollability for horizontally overflowing heatmap
        tabIndex={0}
        className="overflow-x-auto rounded-sm pb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <div className="inline-flex flex-col gap-1">
          {/* Month labels row */}
          <div className={cn("flex items-center pl-8", gridGapClass)} aria-hidden="true">
            {grid.weeks.map((week) => (
              <div
                key={`m-${week.startDay}`}
                className={cn(
                  "shrink-0 font-mono text-[10px] leading-none text-muted",
                  colWidthClass,
                )}
              >
                {week.monthLabel ? (
                  <span className="inline-block whitespace-nowrap">{week.monthLabel}</span>
                ) : null}
              </div>
            ))}
          </div>

          {/* Weekday axis + week columns */}
          <div className="flex items-start gap-1">
            {/* Weekday labels */}
            <div
              aria-hidden="true"
              className={cn(
                "flex w-7 shrink-0 flex-col pr-1 text-right font-mono text-[10px] leading-none text-muted",
                gridGapClass,
              )}
            >
              {WEEKDAY_LABELS.map((label, idx) => (
                <span key={idx} className={cn("flex items-center justify-end", rowHeightClass)}>
                  {label ?? ""}
                </span>
              ))}
            </div>

            {/* Grid columns */}
            <div
              role="grid"
              aria-label={`Activity heatmap (${mode === "combined" ? "combined levels" : "by source"})`}
              className={cn("flex", gridGapClass)}
            >
              {grid.weeks.map((week, weekIdx) => (
                <div key={week.startDay} role="row" className={cn("flex flex-col", gridGapClass)}>
                  {week.days.map((cell, dayIdx) => {
                    if (!cell.inRange) {
                      return (
                        <span
                          key={cell.day}
                          aria-hidden="true"
                          className={cn("block shrink-0", cellOuterClass)}
                        />
                      );
                    }

                    const label = buildCellLabel(cell);
                    const isSelected = selectedDay === cell.day;
                    const protectionRing =
                      cell.protectionKind === "freeze"
                        ? "ring-1 ring-info"
                        : cell.protectionKind === "exam" || cell.protectionKind === "vacation"
                          ? "ring-1 ring-warning"
                          : "";

                    const innerSquare = (
                      <span
                        className={cn(
                          "block size-full rounded-[3px] border border-border/60",
                          protectionRing,
                          cell.isToday && "border-accent",
                          isSelected && "ring-2 ring-accent ring-offset-1 ring-offset-surface",
                        )}
                      >
                        <CellVisual cell={cell} mode={mode} />
                      </span>
                    );

                    return (
                      <Link
                        key={cell.day}
                        href={cellHrefBuilder(cell.day)}
                        role="gridcell"
                        data-heatmap-cell="true"
                        data-day={cell.day}
                        data-week={String(weekIdx)}
                        data-dow={String(dayIdx)}
                        data-level={String(cell.level)}
                        data-total={String(cell.total)}
                        aria-label={label}
                        aria-current={isSelected ? "date" : undefined}
                        title={label}
                        className={cn(
                          "block shrink-0 rounded-sm focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus",
                          cellOuterClass,
                        )}
                      >
                        {innerSquare}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        {mode === "combined" ? (
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span>Levels:</span>
            {(
              [
                { level: 0 as const, label: "0" },
                { level: 1 as const, label: "1-2" },
                { level: 2 as const, label: "3-5" },
                { level: 3 as const, label: "6-9" },
                { level: 4 as const, label: "10+" },
              ] as const
            ).map((entry) => (
              <span key={entry.level} className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-block size-3 rounded-[2px] border border-border/60",
                    LEVEL_BG_CLASS[entry.level],
                  )}
                />
                <span>{entry.label}</span>
              </span>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
            <span>Sources:</span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-3 rounded-[2px] bg-source-cf" />
              <span>Codeforces</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-3 rounded-[2px] bg-source-gh" />
              <span>GitHub</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-3 rounded-[2px] bg-source-manual"
              />
              <span>Manual</span>
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="inline-block size-3 rounded-[2px] bg-heat-0 ring-1 ring-info"
            />
            <span>Freeze</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="inline-block size-3 rounded-[2px] bg-heat-0 ring-1 ring-warning"
            />
            <span>Exam / Vacation</span>
          </span>
        </div>
      </div>
    </div>
  );
}
