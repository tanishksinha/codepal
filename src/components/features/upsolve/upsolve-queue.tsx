"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  Clock,
  ExternalLink,
  MinusCircle,
  StickyNote,
  Timer,
  Trash2,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import {
  dismissUpsolveItem,
  markUpsolveSolved,
  restoreUpsolveItem,
  saveUpsolveNote,
  snoozeUpsolveItem,
} from "@/app/actions/upsolve";
import { useCommandCenter } from "@/components/providers/command-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { formatAgeShort, getVerdictChip } from "@/lib/contests/format";
import type { UpsolveItemView } from "@/lib/db/queries";
import { PALETTE_QUERY_KEY, UPSOLVE_QUERY_KEY } from "@/lib/query-keys";
import { isEditableTarget } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

export interface UpsolveQueueProps {
  initialItems: UpsolveItemView[];
  visibleCap: number;
  cfHandle: string | null;
}

function problemUrl(contestId: number, index: string): string {
  return `https://codeforces.com/contest/${String(contestId)}/problem/${encodeURIComponent(index)}`;
}

function VerdictBadge({ verdict }: { verdict: string | null }) {
  const chip = getVerdictChip(verdict);
  const Icon =
    verdict === "TIME_LIMIT_EXCEEDED" ? Timer : verdict === null ? MinusCircle : AlertCircle;

  return (
    <Badge tone={chip.tone} title={chip.fullLabel}>
      <Icon aria-hidden="true" className="size-3" />
      <span>{chip.label}</span>
    </Badge>
  );
}

export function UpsolveQueue({ initialItems, visibleCap, cfHandle }: UpsolveQueueProps) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { isOverlayOpen, setFocusedUpsolve } = useCommandCenter();
  const reducedMotion = useReducedMotion() ?? false;

  // Keep TanStack Query cache hydrated and synced with RSC refreshes.
  const { data: items } = useQuery<UpsolveItemView[]>({
    queryKey: UPSOLVE_QUERY_KEY,
    queryFn: () => Promise.resolve(initialItems),
    initialData: initialItems,
    staleTime: Infinity,
  });

  React.useEffect(() => {
    queryClient.setQueryData(UPSOLVE_QUERY_KEY, initialItems);
  }, [initialItems, queryClient]);

  // Filters & sort
  const [searchQuery, setSearchQuery] = React.useState<string>("");
  const [selectedTag, setSelectedTag] = React.useState<string>("");
  const [selectedContest, setSelectedContest] = React.useState<string>("");
  const [minRating, setMinRating] = React.useState<string>("");
  const [maxRating, setMaxRating] = React.useState<string>("");
  const [sortBy, setSortBy] = React.useState<"priority" | "oldest">("priority");
  const [showAll, setShowAll] = React.useState<boolean>(false);

  // Keyboard selection & interactive popovers
  const [focusedIndex, setFocusedIndex] = React.useState<number>(0);
  const [openSnoozeId, setOpenSnoozeId] = React.useState<string | null>(null);
  const [openNoteId, setOpenNoteId] = React.useState<string | null>(null);
  const [noteDraft, setNoteDraft] = React.useState<string>("");
  const [solvingIds, setSolvingIds] = React.useState<Set<string>>(() => new Set());
  const rowRefs = React.useRef<Map<string, HTMLLIElement>>(new Map());

  const allTags = React.useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      for (const tag of item.tags) set.add(tag);
    }
    return [...set].sort();
  }, [items]);

  const allContests = React.useMemo(() => {
    const map = new Map<number, string>();
    for (const item of items) {
      if (!map.has(item.contestId)) map.set(item.contestId, item.contestName);
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0]);
  }, [items]);

  const filteredItems = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const minVal = minRating.trim() !== "" ? Number(minRating) : null;
    const maxVal = maxRating.trim() !== "" ? Number(maxRating) : null;

    const list = items.filter((item) => {
      if (q) {
        const hay =
          `${item.problemIndex} ${item.problemName} ${item.contestName} ${item.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (selectedTag && !item.tags.includes(selectedTag)) return false;
      if (selectedContest && String(item.contestId) !== selectedContest) return false;
      if (minVal !== null && Number.isFinite(minVal)) {
        if (item.rating === null || item.rating < minVal) return false;
      }
      if (maxVal !== null && Number.isFinite(maxVal)) {
        if (item.rating === null || item.rating > maxVal) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === "oldest") {
      sorted.sort((a, b) => a.contestEndTime.localeCompare(b.contestEndTime));
    } else {
      sorted.sort((a, b) => b.priority - a.priority);
    }
    return sorted;
  }, [items, searchQuery, selectedTag, selectedContest, minRating, maxRating, sortBy]);

  const visibleItems = showAll ? filteredItems : filteredItems.slice(0, visibleCap);
  const clampedFocusIndex =
    visibleItems.length === 0 ? 0 : Math.min(focusedIndex, visibleItems.length - 1);

  const hasFilters = Boolean(
    searchQuery.trim() || selectedTag || selectedContest || minRating || maxRating,
  );

  const handleMarkSolved = React.useCallback(
    async (item: UpsolveItemView) => {
      const previous = queryClient.getQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY) ?? items;

      const commitRemoval = () => {
        queryClient.setQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY, (old = []) =>
          old.filter((i) => i.id !== item.id),
        );
      };

      if (reducedMotion) {
        commitRemoval();
      } else {
        setSolvingIds((prev) => new Set(prev).add(item.id));
        window.setTimeout(() => {
          commitRemoval();
          setSolvingIds((prev) => {
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
        }, 210);
      }

      const res = await markUpsolveSolved(item.id);
      if (!res.ok) {
        queryClient.setQueryData(UPSOLVE_QUERY_KEY, previous);
        pushToast({
          title: "Could not mark solved",
          description: res.error,
          variant: "danger",
        });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
    },
    [items, pushToast, queryClient, reducedMotion],
  );

  const handleSnooze = React.useCallback(
    async (item: UpsolveItemView, days: 1 | 3 | 7) => {
      setOpenSnoozeId(null);
      const previous = queryClient.getQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY) ?? items;
      queryClient.setQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY, (old = []) =>
        old.filter((i) => i.id !== item.id),
      );

      const res = await snoozeUpsolveItem({ id: item.id, days });
      if (!res.ok) {
        queryClient.setQueryData(UPSOLVE_QUERY_KEY, previous);
        pushToast({ title: "Could not snooze item", description: res.error, variant: "danger" });
        return;
      }

      void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
      pushToast({
        title: `Snoozed ${item.problemIndex}. ${item.problemName}`,
        description: `Hidden for ${String(days)} ${days === 1 ? "day" : "days"}.`,
      });
    },
    [items, pushToast, queryClient],
  );

  const handleDismiss = React.useCallback(
    async (item: UpsolveItemView) => {
      const previous = queryClient.getQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY) ?? items;
      queryClient.setQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY, (old = []) =>
        old.filter((i) => i.id !== item.id),
      );

      const res = await dismissUpsolveItem(item.id);
      if (!res.ok) {
        queryClient.setQueryData(UPSOLVE_QUERY_KEY, previous);
        pushToast({ title: "Could not dismiss item", description: res.error, variant: "danger" });
        return;
      }

      void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
      pushToast({
        title: `Dismissed ${item.problemIndex}. ${item.problemName}`,
        actionLabel: "Undo",
        durationMs: 5000,
        onAction: () => {
          queryClient.setQueryData(UPSOLVE_QUERY_KEY, previous);
          void restoreUpsolveItem(item.id).then(() => {
            void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
          });
        },
      });
    },
    [items, pushToast, queryClient],
  );

  const handleSaveNote = React.useCallback(
    async (item: UpsolveItemView) => {
      const nextNotes = noteDraft.trim();
      const previous = queryClient.getQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY) ?? items;
      setOpenNoteId(null);

      queryClient.setQueryData<UpsolveItemView[]>(UPSOLVE_QUERY_KEY, (old = []) =>
        old.map((i) => (i.id === item.id ? { ...i, notes: nextNotes } : i)),
      );

      const res = await saveUpsolveNote({ id: item.id, notes: nextNotes });
      if (!res.ok) {
        queryClient.setQueryData(UPSOLVE_QUERY_KEY, previous);
        pushToast({ title: "Could not save note", description: res.error, variant: "danger" });
        return;
      }

      pushToast({ title: "Note saved" });
    },
    [items, noteDraft, pushToast, queryClient],
  );

  // Publish currently focused upsolve row to the Command Palette for verb actions (snooze/solve/dismiss/open).
  const focusedItem = visibleItems[clampedFocusIndex] ?? null;
  React.useEffect(() => {
    if (!focusedItem) {
      setFocusedUpsolve(null);
      return;
    }
    setFocusedUpsolve({
      item: focusedItem,
      onSnooze: (days) => handleSnooze(focusedItem, days),
      onMarkSolved: () => handleMarkSolved(focusedItem),
      onDismiss: () => handleDismiss(focusedItem),
      onOpen: () => {
        window.open(
          problemUrl(focusedItem.contestId, focusedItem.problemIndex),
          "_blank",
          "noopener,noreferrer",
        );
      },
    });
    return () => {
      setFocusedUpsolve(null);
    };
  }, [focusedItem, handleDismiss, handleMarkSolved, handleSnooze, setFocusedUpsolve]);

  // Keyboard navigation (SPEC section 8.2): j/k move, o/Enter open, s snooze, d dismiss, n note.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isOverlayOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (visibleItems.length === 0) return;

      const current = visibleItems[clampedFocusIndex];

      if (event.key === "j") {
        event.preventDefault();
        const nextIdx = Math.min(visibleItems.length - 1, clampedFocusIndex + 1);
        setFocusedIndex(nextIdx);
        const nextItem = visibleItems[nextIdx];
        if (nextItem) rowRefs.current.get(nextItem.id)?.focus();
      } else if (event.key === "k") {
        event.preventDefault();
        const prevIdx = Math.max(0, clampedFocusIndex - 1);
        setFocusedIndex(prevIdx);
        const prevItem = visibleItems[prevIdx];
        if (prevItem) rowRefs.current.get(prevItem.id)?.focus();
      } else if ((event.key === "o" || event.key === "Enter") && current) {
        if (event.key === "Enter" && event.target instanceof HTMLButtonElement) return;
        if (event.key === "Enter" && event.target instanceof HTMLAnchorElement) return;
        event.preventDefault();
        window.open(
          problemUrl(current.contestId, current.problemIndex),
          "_blank",
          "noopener,noreferrer",
        );
      } else if (event.key === "s" && current) {
        event.preventDefault();
        setOpenSnoozeId((prev) => (prev === current.id ? null : current.id));
      } else if (event.key === "d" && current) {
        event.preventDefault();
        void handleDismiss(current);
      } else if (event.key === "n" && current) {
        event.preventDefault();
        setNoteDraft(current.notes);
        setOpenNoteId((prev) => (prev === current.id ? null : current.id));
      } else if (event.key === "Escape") {
        setOpenSnoozeId(null);
        setOpenNoteId(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [clampedFocusIndex, handleDismiss, isOverlayOpen, visibleItems]);

  const panelState = items.length === 0 ? "empty" : "ready";

  return (
    <div data-page="upsolve" className="space-y-4">
      <Panel
        title="Upsolve queue"
        state={panelState}
        action={
          <div className="flex items-center gap-2 font-mono text-xs text-muted tabular">
            <span data-testid="upsolve-count">{String(filteredItems.length)} owed</span>
            <span className="hidden text-faint sm:inline">|</span>
            <span className="hidden sm:inline">j/k · o · s · d · n</span>
          </div>
        }
        empty={{
          message: "Queue clear. Nothing owed. Go build.",
          action: !cfHandle ? (
            <Button asChild size="sm" variant="secondary">
              <Link href="/onboarding">Connect Codeforces handle</Link>
            </Button>
          ) : undefined,
        }}
      >
        <div className="space-y-4">
          {/* Filters & sort bar */}
          <div className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-surface-2 p-3">
            <div className="min-w-44 flex-1 space-y-1">
              <label htmlFor="upsolve-search" className="block text-xs text-muted">
                Search (press /)
              </label>
              <Input
                id="upsolve-search"
                type="search"
                data-page-search="true"
                data-testid="upsolve-search-input"
                placeholder="Problem, tag, or contest…"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                }}
                className="text-xs"
              />
            </div>

            <div className="min-w-36 flex-1 space-y-1">
              <label htmlFor="filter-tag" className="block text-xs text-muted">
                Tag
              </label>
              <select
                id="filter-tag"
                value={selectedTag}
                onChange={(e) => {
                  setSelectedTag(e.target.value);
                }}
                className="min-h-9 w-full rounded-md border border-border bg-bg px-2.5 py-1.5 font-mono text-xs text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                <option value="">All tags</option>
                {allTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-44 flex-1 space-y-1">
              <label htmlFor="filter-contest" className="block text-xs text-muted">
                Contest
              </label>
              <select
                id="filter-contest"
                value={selectedContest}
                onChange={(e) => {
                  setSelectedContest(e.target.value);
                }}
                className="min-h-9 w-full rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                <option value="">All contests</option>
                {allContests.map(([id, name]) => (
                  <option key={id} value={String(id)}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-24 space-y-1">
              <label htmlFor="filter-min-rating" className="block text-xs text-muted">
                Min rating
              </label>
              <Input
                id="filter-min-rating"
                type="number"
                inputMode="numeric"
                step={100}
                placeholder="800"
                value={minRating}
                onChange={(e) => {
                  setMinRating(e.target.value);
                }}
                className="font-mono text-xs"
              />
            </div>

            <div className="w-24 space-y-1">
              <label htmlFor="filter-max-rating" className="block text-xs text-muted">
                Max rating
              </label>
              <Input
                id="filter-max-rating"
                type="number"
                inputMode="numeric"
                step={100}
                placeholder="2400"
                value={maxRating}
                onChange={(e) => {
                  setMaxRating(e.target.value);
                }}
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <span className="block text-xs text-muted">Sort</span>
              <div className="inline-flex rounded-md border border-border bg-bg p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSortBy("priority");
                  }}
                  aria-pressed={sortBy === "priority"}
                  className={cn(
                    "min-h-8 rounded-sm px-2.5 font-mono text-xs transition-colors",
                    sortBy === "priority"
                      ? "bg-surface-2 font-medium text-text"
                      : "text-muted hover:text-text",
                  )}
                >
                  Priority
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSortBy("oldest");
                  }}
                  aria-pressed={sortBy === "oldest"}
                  className={cn(
                    "min-h-8 rounded-sm px-2.5 font-mono text-xs transition-colors",
                    sortBy === "oldest"
                      ? "bg-surface-2 font-medium text-text"
                      : "text-muted hover:text-text",
                  )}
                >
                  Oldest first
                </button>
              </div>
            </div>

            {hasFilters ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedTag("");
                  setSelectedContest("");
                  setMinRating("");
                  setMaxRating("");
                }}
              >
                Reset
              </Button>
            ) : null}
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-md border border-border bg-surface-2 p-4 font-mono text-sm text-muted">
              <span className="text-accent">$ </span>
              No items match the current filters.
            </div>
          ) : (
            <ul className="space-y-2" aria-label="Upsolve queue items">
              <AnimatePresence initial={false}>
                {visibleItems.map((item, idx) => {
                  const isFocused = idx === clampedFocusIndex;
                  const isSolving = solvingIds.has(item.id);
                  const url = problemUrl(item.contestId, item.problemIndex);

                  return (
                    <motion.li
                      key={item.id}
                      layout={!reducedMotion}
                      initial={false}
                      animate={{ opacity: isSolving ? 0.55 : 1, height: "auto" }}
                      exit={
                        reducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, height: 0, marginBottom: 0, overflow: "hidden" }
                      }
                      transition={{ duration: reducedMotion ? 0 : 0.15, ease: "easeOut" }}
                      ref={(el) => {
                        if (el) rowRefs.current.set(item.id, el);
                        else rowRefs.current.delete(item.id);
                      }}
                      tabIndex={isFocused ? 0 : -1}
                      onFocus={() => {
                        setFocusedIndex(idx);
                      }}
                      onClick={() => {
                        setFocusedIndex(idx);
                      }}
                      data-testid={`upsolve-row-${String(item.contestId)}-${item.problemIndex}`}
                      className={cn(
                        "flex flex-col justify-between gap-3 rounded-md border bg-surface-2 p-3 transition-colors outline-none lg:flex-row lg:items-center",
                        isFocused ? "border-accent" : "border-border hover:border-border-strong",
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="relative inline-flex items-center gap-1.5 font-medium text-text hover:text-accent"
                          >
                            <span className="font-mono text-accent">{item.problemIndex}.</span>
                            <span>{item.problemName}</span>
                            {isSolving ? (
                              <motion.span
                                aria-hidden="true"
                                initial={{ scaleX: 0 }}
                                animate={{ scaleX: 1 }}
                                transition={{ duration: reducedMotion ? 0 : 0.2, ease: "easeOut" }}
                                style={{ transformOrigin: "left center" }}
                                className="pointer-events-none absolute inset-x-0 top-1/2 h-0.5 bg-success"
                              />
                            ) : null}
                          </a>

                          <Badge tone={item.rating !== null ? "accent" : "muted"}>
                            {item.rating !== null ? String(item.rating) : "unrated"}
                          </Badge>

                          <VerdictBadge verdict={item.attemptVerdict} />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                          <span className="truncate">{item.contestName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular">
                            {formatAgeShort(item.contestEndTime)}
                          </span>
                          {item.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-sm border border-border bg-bg px-1.5 py-0.5 font-mono text-xs text-muted"
                            >
                              {tag}
                            </span>
                          ))}
                          {item.tags.length > 3 ? (
                            <span className="font-mono text-xs text-muted">
                              +{String(item.tags.length - 3)}
                            </span>
                          ) : null}
                        </div>

                        {item.notes ? (
                          <p className="truncate rounded-sm border border-border bg-bg px-2 py-1 text-xs text-muted">
                            {item.notes}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            void handleMarkSolved(item);
                          }}
                          aria-label={`Mark ${item.problemIndex}. ${item.problemName} solved`}
                        >
                          <Check aria-hidden="true" className="size-3.5 text-success" />
                          <span>Solved</span>
                        </Button>

                        <Popover
                          open={openSnoozeId === item.id}
                          onOpenChange={(open) => {
                            setOpenSnoozeId(open ? item.id : null);
                          }}
                        >
                          <PopoverTrigger asChild>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              aria-label={`Snooze ${item.problemIndex}. ${item.problemName}`}
                            >
                              <Clock aria-hidden="true" className="size-3.5" />
                              <span>Snooze</span>
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-48 p-2">
                            <p className="px-2 py-1 font-mono text-xs text-muted">Snooze for</p>
                            <div className="flex flex-col gap-1">
                              {([1, 3, 7] as const).map((days) => (
                                <Button
                                  key={days}
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="justify-start"
                                  onClick={() => {
                                    void handleSnooze(item, days);
                                  }}
                                >
                                  {days === 1 ? "1 day" : days === 3 ? "3 days" : "1 week"}
                                </Button>
                              ))}
                            </div>
                          </PopoverContent>
                        </Popover>

                        <Popover
                          open={openNoteId === item.id}
                          onOpenChange={(open) => {
                            if (open) {
                              setNoteDraft(item.notes);
                              setOpenNoteId(item.id);
                            } else {
                              setOpenNoteId(null);
                            }
                          }}
                        >
                          <PopoverTrigger asChild>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={`Note for ${item.problemIndex}. ${item.problemName}`}
                            >
                              <StickyNote
                                aria-hidden="true"
                                className={cn("size-3.5", item.notes && "text-accent")}
                              />
                              <span>Note</span>
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-80">
                            <div className="space-y-2.5">
                              <label
                                htmlFor={`note-input-${item.id}`}
                                className="block text-xs font-medium text-text"
                              >
                                Notes for {item.problemIndex}. {item.problemName}
                              </label>
                              <textarea
                                id={`note-input-${item.id}`}
                                rows={3}
                                maxLength={2000}
                                value={noteDraft}
                                onChange={(e) => {
                                  setNoteDraft(e.target.value);
                                }}
                                placeholder="Key observation, editorial hint, complexity …"
                                className="w-full rounded-md border border-border bg-bg p-2 text-xs text-text placeholder:text-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                              />
                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setOpenNoteId(null);
                                  }}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => {
                                    void handleSaveNote(item);
                                  }}
                                >
                                  Save note
                                </Button>
                              </div>
                            </div>
                          </PopoverContent>
                        </Popover>

                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            void handleDismiss(item);
                          }}
                          aria-label={`Dismiss ${item.problemIndex}. ${item.problemName}`}
                        >
                          <Trash2 aria-hidden="true" className="size-3.5 text-muted" />
                          <span className="sr-only">Dismiss</span>
                        </Button>

                        <Button asChild size="sm" variant="ghost">
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${item.problemIndex}. ${item.problemName} on Codeforces`}
                          >
                            <ExternalLink aria-hidden="true" className="size-3.5" />
                            <span className="sr-only">Open on Codeforces</span>
                          </a>
                        </Button>
                      </div>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          )}

          {filteredItems.length > visibleCap ? (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setShowAll((prev) => !prev);
                }}
              >
                {showAll
                  ? `Show top ${String(visibleCap)}`
                  : `Show all ${String(filteredItems.length)}`}
              </Button>
            </div>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}
