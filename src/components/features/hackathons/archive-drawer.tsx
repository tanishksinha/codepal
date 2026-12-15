"use client";

import * as React from "react";
import { Archive, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { HackathonCardView } from "@/lib/db/hackathons";
import { OUTCOME_LABELS, type HackathonOutcome } from "@/lib/hackathons/deadlines";

export interface ArchiveDrawerProps {
  open: boolean;
  archivedCards: HackathonCardView[];
  onOpenChange: (open: boolean) => void;
  onRestore: (card: HackathonCardView) => void;
  onDelete: (card: HackathonCardView) => void;
}

function outcomeTone(outcome: HackathonOutcome | null) {
  if (outcome === "won") return "success" as const;
  if (outcome === "placed") return "accent" as const;
  if (outcome === "submitted") return "info" as const;
  return "muted" as const;
}

export function ArchiveDrawer({
  open,
  archivedCards,
  onOpenChange,
  onRestore,
  onDelete,
}: ArchiveDrawerProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="fixed top-0 right-0 left-auto h-full max-h-none w-full max-w-md translate-x-0 translate-y-0 overflow-y-auto rounded-none border-y-0 border-r-0 border-l border-border-strong p-5">
        <div className="space-y-4 pr-8">
          <div className="space-y-1">
            <DialogTitle className="flex items-center gap-2">
              <Archive aria-hidden="true" className="size-4 text-accent" />
              <span>Archive ({String(archivedCards.length)})</span>
            </DialogTitle>
            <DialogDescription>
              Past hackathons with recorded outcomes. Restoring a card returns it to Saved.
            </DialogDescription>
          </div>

          {archivedCards.length === 0 ? (
            <div className="rounded-md border border-border bg-bg p-4 font-mono text-xs text-muted">
              $ Archive is empty. Completed or skipped hackathons appear here.
            </div>
          ) : (
            <ul className="space-y-2.5" data-testid="archive-list">
              {archivedCards.map((card) => (
                <li
                  key={card.id}
                  data-testid={`archive-card-${card.id}`}
                  className="space-y-2.5 rounded-md border border-border bg-bg p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-medium text-text">{card.title}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="neutral">{card.sourceLabel}</Badge>
                        {card.outcome ? (
                          <Badge tone={outcomeTone(card.outcome)}>
                            {OUTCOME_LABELS[card.outcome]}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      data-testid={`restore-card-${card.id}`}
                      onClick={() => {
                        onRestore(card);
                      }}
                    >
                      <RotateCcw aria-hidden="true" className="size-3.5" />
                      <span>Restore to Saved</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        onDelete(card);
                      }}
                    >
                      <Trash2 aria-hidden="true" className="size-3.5 text-danger" />
                      <span className="text-danger">Delete</span>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
