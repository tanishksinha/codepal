"use client";

import * as React from "react";
import { GraduationCap, Shield, Snowflake, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  addProtectionRange,
  applyManualFreeze,
  deleteProtectionRange,
  toggleExamMode,
} from "@/app/actions/activity";
import { ACTIVITY_CONFIG } from "@/config/activity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { effectiveProtectionEndDay } from "@/lib/activity";
import type { StreakProtectionView } from "@/lib/db/activity";

export interface StreakProtectionsPanelProps {
  today: string;
  examModeActive: boolean;
  freezesLeftThisMonth: number;
  eligibleFreezeDays: string[];
  protections: StreakProtectionView[];
}

export function StreakProtectionsPanel({
  today,
  examModeActive,
  freezesLeftThisMonth,
  eligibleFreezeDays,
  protections,
}: StreakProtectionsPanelProps) {
  const router = useRouter();
  const { pushToast } = useToast();
  const [busyFreezeDay, setBusyFreezeDay] = React.useState<string | null>(null);
  const [togglingExam, setTogglingExam] = React.useState(false);
  const [addingRange, setAddingRange] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const [rangeKind, setRangeKind] = React.useState<"exam" | "vacation">("exam");
  const [startDay, setStartDay] = React.useState(today);
  const [endDay, setEndDay] = React.useState(today);
  const [note, setNote] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);

  async function handleApplyFreeze(day: string) {
    if (busyFreezeDay) return;
    setBusyFreezeDay(day);
    const res = await applyManualFreeze({ day });
    setBusyFreezeDay(null);
    if (!res.ok) {
      pushToast({ title: "Freeze not applied", description: res.error, variant: "danger" });
      return;
    }
    pushToast({ title: `Streak freeze applied to ${res.day}` });
    router.refresh();
  }

  async function handleToggleExam() {
    if (togglingExam) return;
    setTogglingExam(true);
    const res = await toggleExamMode();
    setTogglingExam(false);
    if (!res.ok) {
      pushToast({ title: "Could not update exam mode", description: res.error, variant: "danger" });
      return;
    }
    pushToast({
      title: res.active
        ? `Exam mode on (auto-ends after ${String(ACTIVITY_CONFIG.examAutoEndDays)} days)`
        : "Exam mode turned off",
    });
    router.refresh();
  }

  async function handleAddRange(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (addingRange) return;
    setFormError(null);
    if (endDay < startDay) {
      setFormError("End date must be on or after start date.");
      return;
    }
    setAddingRange(true);
    const res = await addProtectionRange({
      kind: rangeKind,
      startDay,
      endDay,
      note: note.trim() || undefined,
    });
    setAddingRange(false);
    if (!res.ok) {
      setFormError(res.error);
      pushToast({ title: "Could not add range", description: res.error, variant: "danger" });
      return;
    }
    setNote("");
    pushToast({
      title: `${rangeKind === "exam" ? "Exam" : "Vacation"} range saved`,
      description: `${startDay} to ${endDay}`,
    });
    router.refresh();
  }

  async function handleDeleteRange(id: string) {
    if (deletingId) return;
    setDeletingId(id);
    const res = await deleteProtectionRange({ id });
    setDeletingId(null);
    if (!res.ok) {
      pushToast({ title: "Could not remove range", description: res.error, variant: "danger" });
      return;
    }
    pushToast({ title: "Protection range removed" });
    router.refresh();
  }

  return (
    <div id="protections" className="space-y-4">
      {/* Quick Exam Mode toggle + Freezes allowance */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-2 p-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <GraduationCap aria-hidden="true" className="size-4 text-warning" />
            <span className="text-sm font-medium text-text">Exam mode</span>
            {examModeActive ? (
              <Badge tone="warning" data-testid="activity-exam-active-badge">
                Exam mode on
              </Badge>
            ) : (
              <Badge tone="muted">Off</Badge>
            )}
          </div>
          <p className="text-xs text-muted">
            Skipped days neither extend nor break your streak. Quick toggle auto-ends after{" "}
            {String(ACTIVITY_CONFIG.examAutoEndDays)} days.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant={examModeActive ? "secondary" : "default"}
          disabled={togglingExam}
          data-testid="activity-toggle-exam-mode"
          onClick={() => {
            void handleToggleExam();
          }}
        >
          {togglingExam ? "Updating…" : examModeActive ? "Turn off exam mode" : "Turn on exam mode"}
        </Button>
      </div>

      {/* Freezes */}
      <div className="space-y-2 rounded-md border border-border bg-surface-2 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Snowflake aria-hidden="true" className="size-4 text-info" />
            <span className="text-sm font-medium text-text">Streak freezes</span>
          </div>
          <span
            data-testid="activity-freezes-left"
            className="font-mono text-xs text-muted tabular"
          >
            {String(freezesLeftThisMonth)} / {String(ACTIVITY_CONFIG.freezesPerMonth)} left this
            month
          </span>
        </div>
        <p className="text-xs text-muted">
          Apply by hand to a missed day within 24 hours after that day ends. Counted against the
          missed day&apos;s calendar month.
        </p>

        {eligibleFreezeDays.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {eligibleFreezeDays.map((day) => (
              <Button
                key={day}
                type="button"
                size="sm"
                variant="secondary"
                disabled={busyFreezeDay === day}
                data-testid={`apply-freeze-${day}`}
                onClick={() => {
                  void handleApplyFreeze(day);
                }}
              >
                <Snowflake aria-hidden="true" className="size-3.5 text-info" />
                <span>{busyFreezeDay === day ? "Applying…" : `Apply freeze to ${day}`}</span>
              </Button>
            ))}
          </div>
        ) : (
          <p className="font-mono text-xs text-muted">
            No missed day is currently inside the 24-hour freeze window.
          </p>
        )}
      </div>

      {/* Add scheduled exam / vacation range */}
      <form
        onSubmit={(e) => {
          void handleAddRange(e);
        }}
        data-testid="protection-range-form"
        className="space-y-3 rounded-md border border-border bg-surface-2 p-3"
      >
        <div className="flex items-center gap-2">
          <Shield aria-hidden="true" className="size-4 text-accent" />
          <span className="text-xs font-medium text-text">Schedule exam or vacation range</span>
        </div>

        {formError ? (
          <div
            role="alert"
            className="rounded-md border border-danger/50 bg-danger/10 px-2.5 py-1.5 text-xs text-danger"
          >
            {formError}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="prot-kind" className="block text-xs text-muted">
              Type
            </label>
            <select
              id="prot-kind"
              value={rangeKind}
              onChange={(e) => {
                setRangeKind(e.target.value === "vacation" ? "vacation" : "exam");
              }}
              data-testid="prot-kind"
              className="h-9 w-full rounded-md border border-border bg-bg px-2.5 text-xs text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <option value="exam">Exam</option>
              <option value="vacation">Vacation</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="prot-start" className="block text-xs text-muted">
              Start day
            </label>
            <Input
              id="prot-start"
              type="date"
              value={startDay}
              onChange={(e) => {
                setStartDay(e.target.value);
              }}
              data-testid="prot-start"
              className="font-mono text-xs"
              required
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="prot-end" className="block text-xs text-muted">
              End day
            </label>
            <Input
              id="prot-end"
              type="date"
              value={endDay}
              min={startDay}
              onChange={(e) => {
                setEndDay(e.target.value);
              }}
              data-testid="prot-end"
              className="font-mono text-xs"
              required
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="prot-note" className="sr-only">
            Protection note
          </label>
          <Input
            id="prot-note"
            type="text"
            value={note}
            maxLength={200}
            placeholder="Optional note (e.g. End-sem exams)"
            onChange={(e) => {
              setNote(e.target.value);
            }}
            data-testid="prot-note"
            className="min-w-0 flex-1 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={addingRange}
            data-testid="prot-submit"
          >
            {addingRange ? "Saving…" : "Add range"}
          </Button>
        </div>
      </form>

      {/* Existing protections list */}
      {protections.length > 0 ? (
        <ul className="space-y-1.5" aria-label="Streak protections">
          {protections.map((p) => {
            const autoEnd =
              p.endDay === null
                ? effectiveProtectionEndDay({
                    kind: p.kind,
                    startDay: p.startDay,
                    endDay: null,
                  })
                : p.endDay;
            return (
              <li
                key={p.id}
                data-testid={`protection-item-${p.kind}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-bg px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={p.kind === "freeze" ? "info" : "warning"}>
                    {p.kind === "freeze" ? "Freeze" : p.kind === "exam" ? "Exam" : "Vacation"}
                  </Badge>
                  <span className="font-mono text-text tabular">
                    {p.kind === "freeze"
                      ? p.startDay
                      : p.endDay === null
                        ? `${p.startDay} → ongoing (auto-ends ${autoEnd})`
                        : `${p.startDay} → ${p.endDay}`}
                  </span>
                  {p.note ? <span className="text-muted">· {p.note}</span> : null}
                </div>

                {p.kind !== "freeze" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={deletingId === p.id}
                    aria-label={`Remove ${p.kind} range starting ${p.startDay}`}
                    onClick={() => {
                      void handleDeleteRange(p.id);
                    }}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5 text-danger" />
                    <span className="sr-only">Remove</span>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
