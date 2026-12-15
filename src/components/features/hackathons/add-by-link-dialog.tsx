"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Globe, Link2, Plus, Trash2 } from "lucide-react";
import { createHackathonCard } from "@/app/actions/hackathons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { HackathonCardView } from "@/lib/db/hackathons";
import {
  ACTIVE_COLUMNS,
  COLUMN_LABELS,
  DEADLINE_KIND_LABELS,
  type ActiveHackathonColumn,
  type DeadlineKind,
  type HackathonMode,
} from "@/lib/hackathons/deadlines";

interface UnfurlResponse {
  url: string;
  finalUrl: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  sourceLabel: string;
}

interface DraftDeadline {
  localId: string;
  kind: DeadlineKind;
  label: string;
  dueLocal: string;
}

export interface AddByLinkDialogProps {
  open: boolean;
  initialMode: "link" | "manual";
  onOpenChange: (open: boolean) => void;
  onCreated: (card: HackathonCardView) => void;
}

function toIsoFromLocalInput(localValue: string): string | null {
  if (!localValue.trim()) return null;
  const date = new Date(localValue);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function AddByLinkDialog({
  open,
  initialMode,
  onOpenChange,
  onCreated,
}: AddByLinkDialogProps) {
  const [flowMode] = React.useState<"link" | "manual">(initialMode);
  const [urlInput, setUrlInput] = React.useState("");
  const [unfurling, setUnfurling] = React.useState(false);
  const [unfurlError, setUnfurlError] = React.useState<string | null>(null);
  const [unfurled, setUnfurled] = React.useState<UnfurlResponse | null>(null);

  const [title, setTitle] = React.useState("");
  const [status, setStatus] = React.useState<ActiveHackathonColumn>("saved");
  const [mode, setMode] = React.useState<HackathonMode>("online");
  const [location, setLocation] = React.useState("");
  const [prizeText, setPrizeText] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [deadlines, setDeadlines] = React.useState<DraftDeadline[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  async function handleUnfurl(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (unfurling || !urlInput.trim()) return;
    setUnfurlError(null);
    setUnfurling(true);

    try {
      const res = await fetch("/api/unfurl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: urlInput.trim() }),
      });
      const body = (await res.json()) as UnfurlResponse & { error?: string };
      if (!res.ok) {
        setUnfurlError(body.error ?? "Could not fetch link preview.");
        setUnfurling(false);
        return;
      }

      setUnfurled(body);
      setTitle(body.title ?? "");
      if (body.description) {
        setNotes(body.description);
      }
    } catch {
      setUnfurlError("Network error while fetching link preview.");
    } finally {
      setUnfurling(false);
    }
  }

  function handleAddDraftDeadline() {
    setDeadlines((prev) => [
      ...prev,
      {
        localId: `${String(Date.now())}-${String(prev.length)}`,
        kind: prev.length === 0 ? "final" : "idea",
        label: prev.length === 0 ? "Final submission" : "Idea / PPT",
        dueLocal: "",
      },
    ]);
  }

  async function handleSave(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setSaveError("Enter a hackathon title.");
      return;
    }

    const parsedDeadlines: Array<{ kind: DeadlineKind; label: string; dueAt: string }> = [];
    for (const dl of deadlines) {
      if (!dl.dueLocal.trim()) continue;
      const iso = toIsoFromLocalInput(dl.dueLocal);
      if (!iso) {
        setSaveError(`Invalid date/time for "${dl.label || dl.kind}".`);
        return;
      }
      parsedDeadlines.push({
        kind: dl.kind,
        label: dl.label.trim() || DEADLINE_KIND_LABELS[dl.kind],
        dueAt: iso,
      });
    }

    setSaveError(null);
    setSaving(true);

    const cardUrl = unfurled?.finalUrl ?? (urlInput.trim() || null);
    const res = await createHackathonCard({
      title: cleanTitle,
      url: cardUrl,
      source: flowMode === "link" && cardUrl ? "link" : "manual",
      status,
      mode,
      location: location.trim() || null,
      prizeText: prizeText.trim() || null,
      notes,
      deadlines: parsedDeadlines,
    });

    setSaving(false);
    if (!res.ok) {
      setSaveError(res.error);
      return;
    }

    onCreated(res.card);
    onOpenChange(false);
  }

  const showDetailsForm = flowMode === "manual" || unfurled !== null || unfurlError !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <div className="space-y-4">
          <div className="space-y-1">
            <DialogTitle>
              {flowMode === "link" ? "Add hackathon by link" : "New hackathon card"}
            </DialogTitle>
            <DialogDescription>
              {flowMode === "link"
                ? "Paste an Unstop, Devfolio, or any public event URL to fetch its title and description, then confirm dates."
                : "Create a blank card on your board with default checklist items and optional deadlines."}
            </DialogDescription>
          </div>

          {flowMode === "link" ? (
            <form
              onSubmit={(e) => {
                void handleUnfurl(e);
              }}
              className="space-y-2"
            >
              <label htmlFor="unfurl-url-input" className="block font-mono text-xs text-muted">
                Event URL
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="unfurl-url-input"
                  type="url"
                  required
                  placeholder="https://unstop.com/hackathons/..."
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                  }}
                  data-testid="add-link-url-input"
                  className="min-w-0 flex-1 font-mono text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={unfurling || !urlInput.trim()}
                  data-testid="add-link-unfurl-btn"
                >
                  <Link2 aria-hidden="true" className="size-3.5" />
                  <span>{unfurling ? "Fetching…" : "Fetch preview"}</span>
                </Button>
              </div>
            </form>
          ) : null}

          {unfurling ? (
            <div className="space-y-2 rounded-md border border-border bg-bg p-3" aria-busy="true">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          ) : null}

          {unfurlError ? (
            <div
              role="alert"
              data-testid="add-link-unfurl-error"
              className="flex items-start gap-2 rounded-md border border-danger/50 bg-danger/10 p-3 text-xs text-danger"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-medium">{unfurlError}</p>
                <p className="text-muted">
                  You can try another public URL or fill in the details below manually.
                </p>
              </div>
            </div>
          ) : null}

          {/* Unfurled metadata preview — intentionally never renders third-party <img> tags */}
          {unfurled ? (
            <div
              data-testid="add-link-preview"
              className="space-y-1.5 rounded-md border border-border-strong bg-bg p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">
                  <Globe aria-hidden="true" className="size-3" />
                  <span>{unfurled.sourceLabel}</span>
                </Badge>
                {unfurled.image ? (
                  <Badge tone="muted">
                    <CheckCircle2 aria-hidden="true" className="size-3 text-success" />
                    <span>OG metadata captured</span>
                  </Badge>
                ) : null}
              </div>
              <p className="text-sm font-semibold text-text">{unfurled.title ?? "Untitled page"}</p>
              {unfurled.description ? (
                <p className="line-clamp-3 text-xs text-muted">{unfurled.description}</p>
              ) : null}
              <p className="truncate font-mono text-xs text-muted">{unfurled.finalUrl}</p>
            </div>
          ) : null}

          {showDetailsForm ? (
            <form
              onSubmit={(e) => {
                void handleSave(e);
              }}
              className="space-y-3 border-t border-border pt-3"
            >
              <div className="space-y-1">
                <label htmlFor="new-card-title" className="block font-mono text-xs text-muted">
                  Title *
                </label>
                <Input
                  id="new-card-title"
                  required
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                  }}
                  placeholder="Smart India Hackathon 2026"
                  data-testid="new-card-title-input"
                />
              </div>

              {flowMode === "manual" ? (
                <div className="space-y-1">
                  <label htmlFor="new-card-url" className="block font-mono text-xs text-muted">
                    Link (optional)
                  </label>
                  <Input
                    id="new-card-url"
                    type="url"
                    value={urlInput}
                    onChange={(e) => {
                      setUrlInput(e.target.value);
                    }}
                    placeholder="https://..."
                    className="font-mono text-xs"
                  />
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="new-card-status" className="block font-mono text-xs text-muted">
                    Column
                  </label>
                  <select
                    id="new-card-status"
                    value={status}
                    onChange={(e) => {
                      setStatus(e.target.value as ActiveHackathonColumn);
                    }}
                    className="min-h-9 w-full rounded-md border border-border bg-bg px-2.5 py-1.5 text-sm text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    {ACTIVE_COLUMNS.map((col) => (
                      <option key={col} value={col}>
                        {COLUMN_LABELS[col]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="new-card-mode" className="block font-mono text-xs text-muted">
                    Mode
                  </label>
                  <select
                    id="new-card-mode"
                    value={mode}
                    onChange={(e) => {
                      setMode(e.target.value as HackathonMode);
                    }}
                    className="min-h-9 w-full rounded-md border border-border bg-bg px-2.5 py-1.5 text-sm text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    <option value="online">Online</option>
                    <option value="offline">Offline</option>
                    <option value="hybrid">Hybrid</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="new-card-location" className="block font-mono text-xs text-muted">
                    Location (optional)
                  </label>
                  <Input
                    id="new-card-location"
                    value={location}
                    onChange={(e) => {
                      setLocation(e.target.value);
                    }}
                    placeholder="Bengaluru / Online"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="new-card-prize" className="block font-mono text-xs text-muted">
                    Prize (optional)
                  </label>
                  <Input
                    id="new-card-prize"
                    value={prizeText}
                    onChange={(e) => {
                      setPrizeText(e.target.value);
                    }}
                    placeholder="$10,000 pool"
                  />
                </div>
              </div>

              {/* Optional initial deadlines */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-muted">Deadlines</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={handleAddDraftDeadline}
                    data-testid="new-card-add-deadline-btn"
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    <span>Add deadline</span>
                  </Button>
                </div>

                {deadlines.map((dl, idx) => (
                  <div
                    key={dl.localId}
                    className="grid gap-2 rounded-md border border-border bg-bg p-2.5 sm:grid-cols-[110px_1fr_1fr_auto]"
                  >
                    <select
                      aria-label={`Deadline ${String(idx + 1)} kind`}
                      value={dl.kind}
                      onChange={(e) => {
                        const kind = e.target.value as DeadlineKind;
                        setDeadlines((prev) =>
                          prev.map((row) =>
                            row.localId === dl.localId
                              ? { ...row, kind, label: DEADLINE_KIND_LABELS[kind] }
                              : row,
                          ),
                        );
                      }}
                      className="min-h-9 rounded-md border border-border bg-surface px-2 text-xs text-text"
                    >
                      <option value="idea">Idea / PPT</option>
                      <option value="final">Final</option>
                      <option value="event">Event</option>
                      <option value="custom">Custom</option>
                    </select>
                    <Input
                      aria-label={`Deadline ${String(idx + 1)} label`}
                      value={dl.label}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDeadlines((prev) =>
                          prev.map((row) =>
                            row.localId === dl.localId ? { ...row, label: val } : row,
                          ),
                        );
                      }}
                      placeholder="Label"
                      className="text-xs"
                    />
                    <Input
                      aria-label={`Deadline ${String(idx + 1)} date and time`}
                      type="datetime-local"
                      value={dl.dueLocal}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDeadlines((prev) =>
                          prev.map((row) =>
                            row.localId === dl.localId ? { ...row, dueLocal: val } : row,
                          ),
                        );
                      }}
                      data-testid={`new-card-deadline-input-${String(idx)}`}
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label="Remove deadline row"
                      onClick={() => {
                        setDeadlines((prev) => prev.filter((row) => row.localId !== dl.localId));
                      }}
                    >
                      <Trash2 aria-hidden="true" className="size-3.5 text-muted" />
                    </Button>
                  </div>
                ))}
              </div>

              {saveError ? (
                <p role="alert" className="text-xs text-danger">
                  {saveError}
                </p>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    onOpenChange(false);
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={saving} data-testid="new-card-submit-btn">
                  {saving ? "Saving…" : "Add to board"}
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
