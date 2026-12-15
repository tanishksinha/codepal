"use client";

import * as React from "react";
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  GitBranch,
  Plus,
  Square,
  Trash2,
} from "lucide-react";
import {
  addCardDeadline,
  addChecklistItem,
  attachTemplateToCard,
  deleteCardDeadline,
  deleteChecklistItem,
  detachTemplateFromCard,
  updateCardDeadline,
  updateChecklistItem,
  updateHackathonCard,
} from "@/app/actions/hackathons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { HackathonCardView, TemplateView } from "@/lib/db/hackathons";
import {
  ACTIVE_COLUMNS,
  COLUMN_LABELS,
  DEADLINE_KIND_LABELS,
  OUTCOME_LABELS,
  formatDeadlineLocal,
  type ActiveHackathonColumn,
  type DeadlineKind,
  type HackathonMode,
  type HackathonOutcome,
} from "@/lib/hackathons/deadlines";
import {
  buildGhTemplateCommand,
  buildGitHubGenerateUrl,
  parseGitHubTemplateUrl,
} from "@/lib/hackathons/templates";
import { DeadlineCountdownChip } from "./deadline-countdown-chip";
import { MarkdownPreview } from "./markdown-preview";

export interface CardDrawerProps {
  card: HackathonCardView | null;
  templates: TemplateView[];
  timezone: string;
  onClose: () => void;
  onCardPatched: (updated: HackathonCardView) => void;
  onArchive: (card: HackathonCardView, outcome: HackathonOutcome) => void;
  onDelete: (card: HackathonCardView) => void;
}

function toLocalDatetimeInput(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

export function CardDrawer(props: CardDrawerProps) {
  if (!props.card) return null;
  return <CardDrawerInner key={props.card.id} {...props} card={props.card} />;
}

function CardDrawerInner({
  card,
  templates,
  timezone,
  onClose,
  onCardPatched,
  onArchive,
  onDelete,
}: Omit<CardDrawerProps, "card"> & { card: HackathonCardView }) {
  const { pushToast } = useToast();

  // Editable card fields (keyed by card.id so switching cards resets state cleanly)
  const [title, setTitle] = React.useState(card.title);
  const [url, setUrl] = React.useState(card.url ?? "");
  const [status, setStatus] = React.useState<ActiveHackathonColumn>(
    card.status === "archived" ? "saved" : card.status,
  );
  const [mode, setMode] = React.useState<HackathonMode>(card.mode);
  const [location, setLocation] = React.useState(card.location ?? "");
  const [prizeText, setPrizeText] = React.useState(card.prizeText ?? "");
  const [eligibility, setEligibility] = React.useState(card.eligibility ?? "");
  const [teamNotes, setTeamNotes] = React.useState(card.teamNotes);
  const [notes, setNotes] = React.useState(card.notes);
  const [notesTab, setNotesTab] = React.useState<"edit" | "preview">("edit");
  const [savingMeta, setSavingMeta] = React.useState(false);

  // Deadlines
  const [newDlKind, setNewDlKind] = React.useState<DeadlineKind>("final");
  const [newDlLabel, setNewDlLabel] = React.useState("Final submission");
  const [newDlDue, setNewDlDue] = React.useState("");
  const [addingDl, setAddingDl] = React.useState(false);
  const [editingDlId, setEditingDlId] = React.useState<string | null>(null);
  const [editDlLabel, setEditDlLabel] = React.useState("");
  const [editDlDue, setEditDlDue] = React.useState("");

  // Checklist
  const [newCheckText, setNewCheckText] = React.useState("");
  const [addingCheck, setAddingCheck] = React.useState(false);

  // Templates & archive
  const [copiedCmdId, setCopiedCmdId] = React.useState<string | null>(null);
  const [archiveOutcome, setArchiveOutcome] = React.useState<HackathonOutcome>("submitted");

  const activeCard = card;
  const attachedSet = new Set(activeCard.templateIds);
  const attachedTemplates = templates.filter((t) => attachedSet.has(t.id));
  const availableTemplates = templates.filter((t) => !attachedSet.has(t.id));
  const doneCount = activeCard.checklist.filter((c) => c.done).length;

  async function handleSaveMeta(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingMeta) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      pushToast({ title: "Title cannot be empty", variant: "danger" });
      return;
    }

    setSavingMeta(true);
    const res = await updateHackathonCard({
      id: activeCard.id,
      title: cleanTitle,
      url: url.trim() || null,
      status,
      mode,
      location: location.trim() || null,
      prizeText: prizeText.trim() || null,
      eligibility: eligibility.trim() || null,
      teamNotes,
      notes,
    });
    setSavingMeta(false);

    if (!res.ok) {
      pushToast({ title: "Could not save card", description: res.error, variant: "danger" });
      return;
    }

    onCardPatched({
      ...activeCard,
      title: cleanTitle,
      url: url.trim() || null,
      status,
      mode,
      location: location.trim() || null,
      prizeText: prizeText.trim() || null,
      eligibility: eligibility.trim() || null,
      teamNotes,
      notes,
    });
    pushToast({ title: "Card saved" });
  }

  async function handleAddDeadline(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (addingDl || !newDlDue.trim()) return;
    const dueDate = new Date(newDlDue);
    if (!Number.isFinite(dueDate.getTime())) {
      pushToast({ title: "Enter a valid deadline date and time", variant: "danger" });
      return;
    }

    setAddingDl(true);
    const res = await addCardDeadline({
      cardId: activeCard.id,
      kind: newDlKind,
      label: newDlLabel.trim() || DEADLINE_KIND_LABELS[newDlKind],
      dueAt: dueDate.toISOString(),
    });
    setAddingDl(false);

    if (!res.ok) {
      pushToast({ title: "Could not add deadline", description: res.error, variant: "danger" });
      return;
    }

    const nextDeadlines = [...activeCard.deadlines, res.deadline].sort((a, b) =>
      a.dueAt.localeCompare(b.dueAt),
    );
    onCardPatched({ ...activeCard, deadlines: nextDeadlines });
    setNewDlDue("");
    pushToast({ title: "Deadline added", description: "Calendar feed & reminders updated." });
  }

  async function handleToggleDeadlineDone(dlId: string, nextDone: boolean) {
    const prev = activeCard.deadlines;
    const optimistic = prev.map((d) => (d.id === dlId ? { ...d, done: nextDone } : d));
    onCardPatched({ ...activeCard, deadlines: optimistic });

    const res = await updateCardDeadline({ id: dlId, done: nextDone });
    if (!res.ok) {
      onCardPatched({ ...activeCard, deadlines: prev });
      pushToast({ title: "Could not update deadline", description: res.error, variant: "danger" });
    }
  }

  async function handleSaveDeadlineEdit(dlId: string) {
    const dueDate = new Date(editDlDue);
    if (!Number.isFinite(dueDate.getTime())) {
      pushToast({ title: "Enter a valid date and time", variant: "danger" });
      return;
    }

    const iso = dueDate.toISOString();
    const label = editDlLabel.trim() || "Deadline";
    const prev = activeCard.deadlines;
    const optimistic = prev
      .map((d) => (d.id === dlId ? { ...d, label, dueAt: iso } : d))
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt));

    onCardPatched({ ...activeCard, deadlines: optimistic });
    setEditingDlId(null);

    const res = await updateCardDeadline({ id: dlId, label, dueAt: iso });
    if (!res.ok) {
      onCardPatched({ ...activeCard, deadlines: prev });
      pushToast({ title: "Could not update deadline", description: res.error, variant: "danger" });
      return;
    }
    pushToast({ title: "Deadline updated", description: "Feed & reminders regenerated." });
  }

  async function handleDeleteDeadline(dlId: string) {
    const prev = activeCard.deadlines;
    onCardPatched({ ...activeCard, deadlines: prev.filter((d) => d.id !== dlId) });
    const res = await deleteCardDeadline({ id: dlId });
    if (!res.ok) {
      onCardPatched({ ...activeCard, deadlines: prev });
      pushToast({ title: "Could not remove deadline", description: res.error, variant: "danger" });
    }
  }

  async function handleAddChecklist(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = newCheckText.trim();
    if (addingCheck || !text) return;
    setAddingCheck(true);
    const res = await addChecklistItem({ cardId: activeCard.id, text });
    setAddingCheck(false);
    if (!res.ok) {
      pushToast({
        title: "Could not add checklist item",
        description: res.error,
        variant: "danger",
      });
      return;
    }
    onCardPatched({ ...activeCard, checklist: [...activeCard.checklist, res.item] });
    setNewCheckText("");
  }

  async function handleToggleChecklist(itemId: string, nextDone: boolean) {
    const prev = activeCard.checklist;
    onCardPatched({
      ...activeCard,
      checklist: prev.map((c) => (c.id === itemId ? { ...c, done: nextDone } : c)),
    });
    const res = await updateChecklistItem({ id: itemId, done: nextDone });
    if (!res.ok) {
      onCardPatched({ ...activeCard, checklist: prev });
      pushToast({ title: "Could not update checklist", description: res.error, variant: "danger" });
    }
  }

  async function handleDeleteChecklist(itemId: string) {
    const prev = activeCard.checklist;
    onCardPatched({
      ...activeCard,
      checklist: prev.filter((c) => c.id !== itemId),
    });
    const res = await deleteChecklistItem({ id: itemId });
    if (!res.ok) {
      onCardPatched({ ...activeCard, checklist: prev });
      pushToast({
        title: "Could not remove checklist item",
        description: res.error,
        variant: "danger",
      });
    }
  }

  async function handleAttachTemplate(templateId: string) {
    if (!templateId) return;
    const prev = activeCard.templateIds;
    if (prev.includes(templateId)) return;
    onCardPatched({ ...activeCard, templateIds: [...prev, templateId] });
    const res = await attachTemplateToCard({ cardId: activeCard.id, templateId });
    if (!res.ok) {
      onCardPatched({ ...activeCard, templateIds: prev });
      pushToast({ title: "Could not attach template", description: res.error, variant: "danger" });
    }
  }

  async function handleDetachTemplate(templateId: string) {
    const prev = activeCard.templateIds;
    onCardPatched({ ...activeCard, templateIds: prev.filter((id) => id !== templateId) });
    const res = await detachTemplateFromCard({ cardId: activeCard.id, templateId });
    if (!res.ok) {
      onCardPatched({ ...activeCard, templateIds: prev });
      pushToast({ title: "Could not detach template", description: res.error, variant: "danger" });
    }
  }

  async function handleCopyGhCommand(tplId: string, cmd: string) {
    try {
      await navigator.clipboard.writeText(cmd);
    } catch {
      // Clipboard may be blocked in headless contexts; still provide visual feedback.
    }
    setCopiedCmdId(tplId);
    pushToast({ title: "Copied gh repo create command", description: cmd });
    window.setTimeout(() => {
      setCopiedCmdId((curr) => (curr === tplId ? null : curr));
    }, 2000);
  }

  return (
    <Dialog
      open={Boolean(card)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        data-testid="card-drawer"
        className="fixed top-0 right-0 left-auto h-full max-h-none w-full max-w-xl translate-x-0 translate-y-0 overflow-y-auto rounded-none border-y-0 border-r-0 border-l border-border-strong p-5"
      >
        <div className="space-y-6 pr-8">
          {/* Header */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{activeCard.sourceLabel}</Badge>
              <Badge tone="accent">{COLUMN_LABELS[status]}</Badge>
              {activeCard.sourceUrl ? (
                <a
                  href={activeCard.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
                >
                  <span>Source link</span>
                  <ExternalLink aria-hidden="true" className="size-3" />
                </a>
              ) : null}
            </div>
            <DialogTitle className="text-lg">{activeCard.title}</DialogTitle>
            <DialogDescription>
              Manage details, deadlines, checklist progress, notes, and starter templates.
            </DialogDescription>
          </div>

          {/* 1. Deadlines */}
          <section
            aria-labelledby="drawer-deadlines-heading"
            className="space-y-3 border-t border-border pt-4"
          >
            <h3
              id="drawer-deadlines-heading"
              className="font-mono text-xs font-medium tracking-wide text-muted uppercase"
            >
              Deadlines ({String(activeCard.deadlines.length)})
            </h3>

            {activeCard.deadlines.length === 0 ? (
              <p className="font-mono text-xs text-muted">
                $ No deadlines set yet. Add one below to feed your calendar and reminders.
              </p>
            ) : (
              <ul className="space-y-2" data-testid="drawer-deadlines-list">
                {activeCard.deadlines.map((dl) => {
                  const isEditing = editingDlId === dl.id;
                  return (
                    <li
                      key={dl.id}
                      data-testid={`drawer-deadline-${dl.id}`}
                      className="space-y-2 rounded-md border border-border bg-bg p-3"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="grid gap-2 sm:grid-cols-2">
                            <Input
                              aria-label="Edit deadline label"
                              value={editDlLabel}
                              onChange={(e) => {
                                setEditDlLabel(e.target.value);
                              }}
                              data-testid="edit-deadline-label-input"
                              className="text-xs"
                            />
                            <Input
                              aria-label="Edit deadline date and time"
                              type="datetime-local"
                              value={editDlDue}
                              onChange={(e) => {
                                setEditDlDue(e.target.value);
                              }}
                              data-testid="edit-deadline-due-input"
                              className="font-mono text-xs"
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              data-testid="save-deadline-edit-btn"
                              onClick={() => {
                                void handleSaveDeadlineEdit(dl.id);
                              }}
                            >
                              Save deadline
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setEditingDlId(null);
                              }}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-start gap-2">
                            <button
                              type="button"
                              aria-label={
                                dl.done ? `Mark ${dl.label} open` : `Mark ${dl.label} done`
                              }
                              onClick={() => {
                                void handleToggleDeadlineDone(dl.id, !dl.done);
                              }}
                              className="rounded mt-0.5 text-muted hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                            >
                              {dl.done ? (
                                <CheckSquare aria-hidden="true" className="size-4 text-success" />
                              ) : (
                                <Square aria-hidden="true" className="size-4" />
                              )}
                            </button>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-sm font-medium ${dl.done ? "text-muted line-through" : "text-text"}`}
                                >
                                  {dl.label}
                                </span>
                                <Badge tone="muted">{DEADLINE_KIND_LABELS[dl.kind]}</Badge>
                              </div>
                              <p className="font-mono text-xs text-muted tabular">
                                {formatDeadlineLocal(dl.dueAt, timezone)}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {!dl.done ? (
                              <DeadlineCountdownChip dueAtIso={dl.dueAt} />
                            ) : (
                              <Badge tone="success">Done</Badge>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              data-testid={`edit-deadline-btn-${dl.id}`}
                              onClick={() => {
                                setEditingDlId(dl.id);
                                setEditDlLabel(dl.label);
                                setEditDlDue(toLocalDatetimeInput(dl.dueAt));
                              }}
                            >
                              Edit
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={`Delete deadline ${dl.label}`}
                              onClick={() => {
                                void handleDeleteDeadline(dl.id);
                              }}
                            >
                              <Trash2 aria-hidden="true" className="size-3.5 text-muted" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <form
              onSubmit={(e) => {
                void handleAddDeadline(e);
              }}
              className="grid gap-2 rounded-md border border-border bg-bg p-2.5 sm:grid-cols-[110px_1fr_1fr_auto]"
            >
              <select
                aria-label="New deadline kind"
                value={newDlKind}
                onChange={(e) => {
                  const kind = e.target.value as DeadlineKind;
                  setNewDlKind(kind);
                  setNewDlLabel(DEADLINE_KIND_LABELS[kind]);
                }}
                className="min-h-9 rounded-md border border-border bg-surface px-2 text-xs text-text"
              >
                <option value="idea">Idea / PPT</option>
                <option value="final">Final</option>
                <option value="event">Event</option>
                <option value="custom">Custom</option>
              </select>
              <Input
                aria-label="New deadline label"
                value={newDlLabel}
                onChange={(e) => {
                  setNewDlLabel(e.target.value);
                }}
                placeholder="Label"
                className="text-xs"
              />
              <Input
                aria-label="New deadline date and time"
                type="datetime-local"
                required
                value={newDlDue}
                onChange={(e) => {
                  setNewDlDue(e.target.value);
                }}
                data-testid="drawer-add-deadline-due"
                className="font-mono text-xs"
              />
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={addingDl || !newDlDue}
                data-testid="drawer-add-deadline-btn"
              >
                <Plus aria-hidden="true" className="size-3.5" />
                <span>Add</span>
              </Button>
            </form>
          </section>

          {/* 2. Checklist */}
          <section
            aria-labelledby="drawer-checklist-heading"
            className="space-y-3 border-t border-border pt-4"
          >
            <div className="flex items-center justify-between">
              <h3
                id="drawer-checklist-heading"
                className="font-mono text-xs font-medium tracking-wide text-muted uppercase"
              >
                Checklist ({String(doneCount)}/{String(activeCard.checklist.length)})
              </h3>
            </div>

            <ul className="space-y-1.5" data-testid="drawer-checklist">
              {activeCard.checklist.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-bg px-2.5 py-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      void handleToggleChecklist(item.id, !item.done);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    {item.done ? (
                      <CheckSquare aria-hidden="true" className="size-4 shrink-0 text-success" />
                    ) : (
                      <Square aria-hidden="true" className="size-4 shrink-0 text-muted" />
                    )}
                    <span className={item.done ? "text-muted line-through" : "text-text"}>
                      {item.text}
                    </span>
                  </button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove checklist item ${item.text}`}
                    onClick={() => {
                      void handleDeleteChecklist(item.id);
                    }}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5 text-muted" />
                  </Button>
                </li>
              ))}
            </ul>

            <form
              onSubmit={(e) => {
                void handleAddChecklist(e);
              }}
              className="flex items-center gap-2"
            >
              <Input
                aria-label="New checklist item"
                value={newCheckText}
                onChange={(e) => {
                  setNewCheckText(e.target.value);
                }}
                placeholder="Add checklist step..."
                className="text-xs"
              />
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={addingCheck || !newCheckText.trim()}
              >
                <Plus aria-hidden="true" className="size-3.5" />
                <span>Add</span>
              </Button>
            </form>
          </section>

          {/* 3. Template Vault attachment */}
          <section
            aria-labelledby="drawer-templates-heading"
            className="space-y-3 border-t border-border pt-4"
          >
            <h3
              id="drawer-templates-heading"
              className="font-mono text-xs font-medium tracking-wide text-muted uppercase"
            >
              Starter templates
            </h3>

            {attachedTemplates.length > 0 ? (
              <ul className="space-y-2" data-testid="drawer-attached-templates">
                {attachedTemplates.map((tpl) => {
                  const parsed = parseGitHubTemplateUrl(tpl.repoUrl);
                  const generateUrl = parsed
                    ? buildGitHubGenerateUrl(parsed.owner, parsed.repo)
                    : tpl.repoUrl;
                  const ghCmd = parsed
                    ? buildGhTemplateCommand(activeCard.title, parsed.owner, parsed.repo)
                    : null;

                  return (
                    <li
                      key={tpl.id}
                      className="space-y-2 rounded-md border border-border bg-bg p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <GitBranch aria-hidden="true" className="size-3.5 text-accent" />
                          <span className="text-sm font-medium text-text">{tpl.name}</span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            void handleDetachTemplate(tpl.id);
                          }}
                        >
                          Detach
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button asChild size="sm" variant="secondary">
                          <a
                            href={generateUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid={`use-template-link-${tpl.id}`}
                          >
                            <span>Use template</span>
                            <ExternalLink aria-hidden="true" className="size-3.5" />
                          </a>
                        </Button>

                        {ghCmd ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            data-testid={`copy-gh-cmd-${tpl.id}`}
                            onClick={() => {
                              void handleCopyGhCommand(tpl.id, ghCmd);
                            }}
                          >
                            {copiedCmdId === tpl.id ? (
                              <Check aria-hidden="true" className="size-3.5 text-success" />
                            ) : (
                              <Copy aria-hidden="true" className="size-3.5" />
                            )}
                            <span>{copiedCmdId === tpl.id ? "Copied CLI" : "Copy gh command"}</span>
                          </Button>
                        ) : null}
                      </div>

                      {ghCmd ? (
                        <code
                          data-testid={`gh-cmd-preview-${tpl.id}`}
                          className="rounded block overflow-x-auto border border-border bg-surface px-2 py-1 font-mono text-[11px] text-muted"
                        >
                          {ghCmd}
                        </code>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="font-mono text-xs text-muted">
                $ No template attached. Pick one from your Template Vault below.
              </p>
            )}

            {availableTemplates.length > 0 ? (
              <div className="flex items-center gap-2">
                <label htmlFor="attach-template-select" className="sr-only">
                  Attach template from vault
                </label>
                <select
                  id="attach-template-select"
                  defaultValue=""
                  data-testid="drawer-attach-template-select"
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val) {
                      void handleAttachTemplate(val);
                      e.target.value = "";
                    }
                  }}
                  className="min-h-9 flex-1 rounded-md border border-border bg-bg px-2.5 text-xs text-text"
                >
                  <option value="">Attach template from vault…</option>
                  {availableTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} ({tpl.stack.join(", ") || "GitHub"})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </section>

          {/* 4. Editable details & Markdown notes */}
          <form
            onSubmit={(e) => {
              void handleSaveMeta(e);
            }}
            className="space-y-3 border-t border-border pt-4"
          >
            <h3 className="font-mono text-xs font-medium tracking-wide text-muted uppercase">
              Details &amp; notes
            </h3>

            <div className="space-y-1">
              <label htmlFor="drawer-title" className="block font-mono text-xs text-muted">
                Title
              </label>
              <Input
                id="drawer-title"
                required
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="drawer-url" className="block font-mono text-xs text-muted">
                Event link
              </label>
              <Input
                id="drawer-url"
                type="url"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                }}
                placeholder="https://..."
                className="font-mono text-xs"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="drawer-status" className="block font-mono text-xs text-muted">
                  Column
                </label>
                <select
                  id="drawer-status"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as ActiveHackathonColumn);
                  }}
                  className="min-h-9 w-full rounded-md border border-border bg-bg px-2.5 text-sm text-text"
                >
                  {ACTIVE_COLUMNS.map((col) => (
                    <option key={col} value={col}>
                      {COLUMN_LABELS[col]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="drawer-mode" className="block font-mono text-xs text-muted">
                  Mode
                </label>
                <select
                  id="drawer-mode"
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value as HackathonMode);
                  }}
                  className="min-h-9 w-full rounded-md border border-border bg-bg px-2.5 text-sm text-text"
                >
                  <option value="online">Online</option>
                  <option value="offline">Offline</option>
                  <option value="hybrid">Hybrid</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="drawer-location" className="block font-mono text-xs text-muted">
                  Location
                </label>
                <Input
                  id="drawer-location"
                  value={location}
                  onChange={(e) => {
                    setLocation(e.target.value);
                  }}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="drawer-prize" className="block font-mono text-xs text-muted">
                  Prize
                </label>
                <Input
                  id="drawer-prize"
                  value={prizeText}
                  onChange={(e) => {
                    setPrizeText(e.target.value);
                  }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="drawer-eligibility" className="block font-mono text-xs text-muted">
                Eligibility
              </label>
              <Input
                id="drawer-eligibility"
                value={eligibility}
                onChange={(e) => {
                  setEligibility(e.target.value);
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="drawer-team-notes" className="block font-mono text-xs text-muted">
                Team notes
              </label>
              <textarea
                id="drawer-team-notes"
                rows={2}
                value={teamNotes}
                onChange={(e) => {
                  setTeamNotes(e.target.value);
                }}
                placeholder="Roles, teammates, Discord channel..."
                className="w-full rounded-md border border-border bg-bg p-2.5 text-sm text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              />
            </div>

            {/* Notes with Edit / Markdown Preview */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="drawer-notes" className="font-mono text-xs text-muted">
                  Notes (Markdown)
                </label>
                <div className="flex items-center gap-1" role="tablist" aria-label="Notes view">
                  <Button
                    type="button"
                    size="sm"
                    variant={notesTab === "edit" ? "secondary" : "ghost"}
                    role="tab"
                    aria-selected={notesTab === "edit"}
                    onClick={() => {
                      setNotesTab("edit");
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={notesTab === "preview" ? "secondary" : "ghost"}
                    role="tab"
                    aria-selected={notesTab === "preview"}
                    data-testid="drawer-notes-preview-tab"
                    onClick={() => {
                      setNotesTab("preview");
                    }}
                  >
                    Preview
                  </Button>
                </div>
              </div>

              {notesTab === "edit" ? (
                <textarea
                  id="drawer-notes"
                  rows={5}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                  }}
                  data-testid="drawer-notes-input"
                  placeholder="Idea outline, APIs, links (`[Docs](https://...)`)..."
                  className="w-full rounded-md border border-border bg-bg p-2.5 font-mono text-xs text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                />
              ) : (
                <div
                  data-testid="drawer-notes-preview"
                  className="min-h-28 rounded-md border border-border bg-bg p-3"
                >
                  <MarkdownPreview content={notes} />
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={savingMeta} data-testid="drawer-save-btn">
                {savingMeta ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </form>

          {/* 5. Archive & Delete */}
          <section
            aria-label="Archive or delete card"
            className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="drawer-archive-outcome" className="sr-only">
                Archive outcome
              </label>
              <select
                id="drawer-archive-outcome"
                value={archiveOutcome}
                onChange={(e) => {
                  setArchiveOutcome(e.target.value as HackathonOutcome);
                }}
                data-testid="drawer-archive-outcome-select"
                className="min-h-9 rounded-md border border-border bg-bg px-2.5 text-xs text-text"
              >
                {(Object.keys(OUTCOME_LABELS) as HackathonOutcome[]).map((key) => (
                  <option key={key} value={key}>
                    Outcome: {OUTCOME_LABELS[key]}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="drawer-archive-btn"
                onClick={() => {
                  onArchive(activeCard, archiveOutcome);
                }}
              >
                <Archive aria-hidden="true" className="size-3.5" />
                <span>Archive</span>
              </Button>
            </div>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="drawer-delete-btn"
              onClick={() => {
                onDelete(activeCard);
              }}
            >
              <Trash2 aria-hidden="true" className="size-3.5 text-danger" />
              <span className="text-danger">Delete card</span>
            </Button>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
