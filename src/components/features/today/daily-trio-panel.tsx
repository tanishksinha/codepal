"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, ExternalLink, Eye, EyeOff, RefreshCw, Sparkles } from "lucide-react";
import { setShowTrioTags, swapDailyTrioSlot, toggleCsesTrioDone } from "@/app/actions/trio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import type { DailyTrioBundle, DailyTrioSlotView } from "@/lib/db/trio";
import { PALETTE_QUERY_KEY, TRIO_QUERY_KEY } from "@/lib/query-keys";
import { getTrioRatingRange, isTrioComplete, type TrioSlot } from "@/lib/trio";
import { cn } from "@/lib/utils";

export interface DailyTrioPanelProps {
  initialTrio: DailyTrioBundle;
  cfHandle: string | null;
}

const SLOT_META: Record<TrioSlot, { label: string; tone: "accent" | "warning" | "info" }> = {
  warmup: { label: "Warm-up", tone: "info" },
  stretch: { label: "Stretch", tone: "warning" },
  cses: { label: "CSES", tone: "accent" },
};

function getProblemHref(slot: DailyTrioSlotView): string {
  if (slot.problemRef.kind === "codeforces") {
    return `https://codeforces.com/contest/${String(slot.problemRef.contestId)}/problem/${encodeURIComponent(slot.problemRef.index)}`;
  }
  return `https://cses.fi/problemset/task/${String(slot.problemRef.taskId)}`;
}

export function DailyTrioPanel({ initialTrio, cfHandle }: DailyTrioPanelProps) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [swappingSlot, setSwappingSlot] = React.useState<TrioSlot | null>(null);
  const [togglingCses, setTogglingCses] = React.useState(false);

  const { data: trio } = useQuery<DailyTrioBundle>({
    queryKey: TRIO_QUERY_KEY,
    queryFn: () => Promise.resolve(initialTrio),
    initialData: initialTrio,
    staleTime: Infinity,
  });

  React.useEffect(() => {
    queryClient.setQueryData(TRIO_QUERY_KEY, initialTrio);
  }, [initialTrio, queryClient]);

  const bySlot = React.useMemo(
    () => new Map<TrioSlot, DailyTrioSlotView>(trio.slots.map((s) => [s.slot, s])),
    [trio.slots],
  );

  const completedCount = trio.slots.filter((s) => s.completedAt !== null).length;
  const allDone = isTrioComplete(trio.slots);
  const warmupRange = getTrioRatingRange(trio.ratingBase, "warmup");
  const stretchRange = getTrioRatingRange(trio.ratingBase, "stretch");

  async function handleToggleTags() {
    const nextValue = !trio.showTrioTags;
    const previous = queryClient.getQueryData<DailyTrioBundle>(TRIO_QUERY_KEY) ?? trio;
    queryClient.setQueryData<DailyTrioBundle>(TRIO_QUERY_KEY, {
      ...previous,
      showTrioTags: nextValue,
    });

    const res = await setShowTrioTags({ showTrioTags: nextValue });
    if (!res.ok) {
      queryClient.setQueryData(TRIO_QUERY_KEY, previous);
      pushToast({
        title: "Could not update tag visibility",
        description: res.error,
        variant: "danger",
      });
      return;
    }

    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
  }

  async function handleSwap(slotView: DailyTrioSlotView) {
    if (slotView.swapped || slotView.completedAt !== null || swappingSlot !== null) return;
    setSwappingSlot(slotView.slot);

    const res = await swapDailyTrioSlot({ day: trio.day, slot: slotView.slot });
    setSwappingSlot(null);

    if (!res.ok) {
      pushToast({
        title: "Could not swap slot",
        description: res.error,
        variant: "danger",
      });
      return;
    }

    queryClient.setQueryData<DailyTrioBundle>(TRIO_QUERY_KEY, (old) => {
      const base = old ?? trio;
      return {
        ...base,
        slots: base.slots.map((s) => (s.slot === res.slot.slot ? res.slot : s)),
      };
    });
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
    pushToast({ title: `Swapped ${SLOT_META[slotView.slot].label} for today` });
  }

  async function handleToggleCses(slotView: DailyTrioSlotView) {
    if (slotView.problemRef.kind !== "cses" || togglingCses) return;
    const nextDone = slotView.completedAt === null;
    const optimisticAt = nextDone ? new Date().toISOString() : null;
    const previous = queryClient.getQueryData<DailyTrioBundle>(TRIO_QUERY_KEY) ?? trio;

    setTogglingCses(true);
    queryClient.setQueryData<DailyTrioBundle>(TRIO_QUERY_KEY, {
      ...previous,
      slots: previous.slots.map((s) =>
        s.slot === "cses" ? { ...s, completedAt: optimisticAt } : s,
      ),
    });

    const res = await toggleCsesTrioDone({
      day: trio.day,
      taskId: slotView.problemRef.taskId,
      done: nextDone,
    });
    setTogglingCses(false);

    if (!res.ok) {
      queryClient.setQueryData(TRIO_QUERY_KEY, previous);
      pushToast({
        title: "Could not update CSES task",
        description: res.error,
        variant: "danger",
      });
      return;
    }

    queryClient.setQueryData<DailyTrioBundle>(TRIO_QUERY_KEY, (old) => {
      const base = old ?? previous;
      return {
        ...base,
        slots: base.slots.map((s) =>
          s.slot === "cses" ? { ...s, completedAt: res.completedAt } : s,
        ),
      };
    });
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
  }

  const slotOrder: TrioSlot[] = ["warmup", "stretch", "cses"];
  const hasAnySlot = trio.slots.length > 0;

  return (
    <Panel
      title="Daily Trio"
      data-testid="daily-trio-panel"
      state={hasAnySlot ? "ready" : "empty"}
      empty={{
        message: "Sync Codeforces to populate today's trio.",
      }}
      action={
        <div className="flex items-center gap-2">
          <span data-testid="trio-progress-count" className="font-mono text-xs text-muted tabular">
            {String(completedCount)}/3 done
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={trio.showTrioTags}
            data-testid="trio-toggle-tags"
            onClick={() => {
              void handleToggleTags();
            }}
            className="min-h-8 px-2 font-mono text-xs"
          >
            {trio.showTrioTags ? (
              <>
                <EyeOff aria-hidden="true" className="size-3.5" />
                <span>Hide tags</span>
              </>
            ) : (
              <>
                <Eye aria-hidden="true" className="size-3.5" />
                <span>Show tags</span>
              </>
            )}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {allDone ? (
          <div
            role="status"
            data-testid="trio-complete-banner"
            className="flex items-center gap-2 rounded-md border border-success/50 bg-surface-2 px-3 py-2 font-mono text-xs text-success"
          >
            <Sparkles aria-hidden="true" className="size-4 shrink-0" />
            <span>Trio done. Streak safe.</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {slotOrder.map((slotKey) => {
            const slotView = bySlot.get(slotKey);
            const meta = SLOT_META[slotKey];
            const rangeText =
              slotKey === "warmup"
                ? `${String(warmupRange.min)}–${String(warmupRange.max)}`
                : slotKey === "stretch"
                  ? `${String(stretchRange.min)}–${String(stretchRange.max)}`
                  : "Core order";

            if (!slotView) {
              return (
                <article
                  key={slotKey}
                  data-testid={`trio-card-${slotKey}`}
                  className="flex flex-col justify-between gap-3 rounded-md border border-border bg-surface-2 p-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <span className="font-mono text-xs text-muted tabular">{rangeText}</span>
                    </div>
                    <p className="font-mono text-xs text-muted">
                      <span className="text-accent">$ </span>
                      {cfHandle
                        ? "Waiting for problemset cache."
                        : "Sync Codeforces to load problems."}
                    </p>
                  </div>
                </article>
              );
            }

            const isCompleted = slotView.completedAt !== null;
            const href = getProblemHref(slotView);
            const titleText =
              slotView.problemRef.kind === "codeforces"
                ? `${slotView.problemRef.index}. ${slotView.problemRef.name}`
                : slotView.problemRef.title;
            const chipValue =
              slotView.problemRef.kind === "codeforces"
                ? String(slotView.problemRef.rating)
                : `#${String(slotView.problemRef.sortOrder)}`;
            const visibleTags =
              slotView.problemRef.kind === "codeforces"
                ? slotView.problemRef.tags
                : [slotView.problemRef.category];

            return (
              <article
                key={slotKey}
                data-testid={`trio-card-${slotKey}`}
                data-problem-id={
                  slotView.problemRef.kind === "codeforces"
                    ? `${String(slotView.problemRef.contestId)}-${slotView.problemRef.index}`
                    : `cses-${String(slotView.problemRef.taskId)}`
                }
                className={cn(
                  "flex flex-col justify-between gap-3 rounded-md border bg-surface-2 p-3 transition-colors",
                  isCompleted ? "border-success/50" : "border-border hover:border-border-strong",
                )}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge tone={isCompleted ? "success" : meta.tone}>{meta.label}</Badge>
                      <Badge tone="muted">{chipValue}</Badge>
                    </div>
                    {isCompleted ? (
                      <span className="inline-flex items-center gap-1 font-mono text-xs text-success">
                        <CheckCircle2 aria-hidden="true" className="size-3.5" />
                        <span>Done</span>
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-muted tabular">{rangeText}</span>
                    )}
                  </div>

                  <div>
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "relative inline-flex items-center gap-1 text-sm font-medium transition-colors hover:text-accent",
                        isCompleted ? "text-muted" : "text-text",
                      )}
                    >
                      <span className="relative">
                        {titleText}
                        {isCompleted ? (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 top-1/2 h-0.5 origin-left animate-strike bg-success"
                          />
                        ) : null}
                      </span>
                      <ExternalLink aria-hidden="true" className="size-3 shrink-0 text-muted" />
                    </a>
                  </div>

                  {trio.showTrioTags && visibleTags.length > 0 ? (
                    <div
                      data-testid={`trio-tags-${slotKey}`}
                      className="flex flex-wrap gap-1 pt-0.5"
                    >
                      {visibleTags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-sm border border-border bg-bg px-1.5 py-0.5 font-mono text-xs text-muted"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                  {slotView.problemRef.kind === "cses" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={isCompleted ? "ghost" : "secondary"}
                      disabled={togglingCses}
                      data-testid="trio-cses-toggle"
                      onClick={() => {
                        void handleToggleCses(slotView);
                      }}
                    >
                      <Check
                        aria-hidden="true"
                        className={cn("size-3.5", isCompleted && "text-success")}
                      />
                      <span>{isCompleted ? "Done (undo)" : "Mark done"}</span>
                    </Button>
                  ) : (
                    <span className="font-mono text-xs text-muted">
                      {isCompleted ? "Synced OK" : "Auto-completes on sync"}
                    </span>
                  )}

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={slotView.swapped || isCompleted || swappingSlot !== null}
                    data-testid={`trio-swap-${slotKey}`}
                    aria-label={
                      slotView.swapped
                        ? `${meta.label} already swapped today`
                        : `Swap ${meta.label} problem`
                    }
                    onClick={() => {
                      void handleSwap(slotView);
                    }}
                  >
                    <RefreshCw
                      aria-hidden="true"
                      className={cn("size-3.5", swappingSlot === slotKey && "animate-spin")}
                    />
                    <span>{slotView.swapped ? "Swapped" : "Swap"}</span>
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}
