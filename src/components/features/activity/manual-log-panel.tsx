"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { logManualActivity } from "@/app/actions/activity";
import { MANUAL_ACTIVITY_KINDS, type ManualActivityKind } from "@/config/activity";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

export interface ManualLogFormProps {
  defaultDay: string;
  maxDay: string;
  onSuccess?: (day: string) => void;
  idPrefix?: string;
}

const POINT_CHOICES = [1, 2, 3] as const;

export function ManualLogForm({
  defaultDay,
  maxDay,
  onSuccess,
  idPrefix = "manual-log",
}: ManualLogFormProps) {
  const router = useRouter();
  const { pushToast } = useToast();
  const [kind, setKind] = React.useState<ManualActivityKind>("study");
  const [points, setPoints] = React.useState<number>(2);
  const [day, setDay] = React.useState<string>(defaultDay);
  const [note, setNote] = React.useState<string>("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setSaving(true);
    const res = await logManualActivity({
      kind,
      points,
      day,
      note: note.trim() || undefined,
    });
    setSaving(false);

    if (!res.ok) {
      setError(res.error);
      pushToast({ title: "Could not log activity", description: res.error, variant: "danger" });
      return;
    }

    setNote("");
    pushToast({
      title: `Logged +${String(points)} pt (${MANUAL_ACTIVITY_KINDS.find((k) => k.value === kind)?.label ?? kind})`,
      description: `Recorded on ${res.day}`,
    });
    router.refresh();
    onSuccess?.(res.day);
  }

  return (
    <form
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      data-testid={`${idPrefix}-form`}
      className="space-y-3"
    >
      {error ? (
        <div
          role="alert"
          className="rounded-md border border-danger/50 bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-text">Category</span>
        <div role="radiogroup" aria-label="Activity category" className="grid grid-cols-2 gap-2">
          {MANUAL_ACTIVITY_KINDS.map((option) => {
            const selected = kind === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`${idPrefix}-kind-${option.value}`}
                onClick={() => {
                  setKind(option.value);
                }}
                className={cn(
                  "min-h-11 rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus md:min-h-9",
                  selected
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-bg text-muted hover:border-border-strong hover:text-text",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-text">Points (1 to 3)</span>
          <div role="radiogroup" aria-label="Activity points" className="flex gap-2">
            {POINT_CHOICES.map((val) => {
              const selected = points === val;
              return (
                <button
                  key={val}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`${idPrefix}-points-${String(val)}`}
                  onClick={() => {
                    setPoints(val);
                  }}
                  className={cn(
                    "min-h-11 flex-1 rounded-md border font-mono text-xs font-semibold tabular transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus md:min-h-9",
                    selected
                      ? "border-accent bg-accent/15 text-accent"
                      : "border-border bg-bg text-muted hover:border-border-strong hover:text-text",
                  )}
                >
                  +{String(val)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-day`} className="block text-xs font-medium text-text">
            Date
          </label>
          <Input
            id={`${idPrefix}-day`}
            type="date"
            value={day}
            max={maxDay}
            onChange={(e) => {
              if (e.target.value) setDay(e.target.value);
            }}
            data-testid={`${idPrefix}-day`}
            className="font-mono text-xs"
            required
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-note`} className="block text-xs font-medium text-text">
          Note <span className="font-normal text-muted">(optional)</span>
        </label>
        <Input
          id={`${idPrefix}-note`}
          type="text"
          value={note}
          maxLength={160}
          placeholder="e.g. DP chapter notes, OS midterm review"
          onChange={(e) => {
            setNote(e.target.value);
          }}
          data-testid={`${idPrefix}-note`}
          className="text-xs"
        />
      </div>

      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={saving} data-testid={`${idPrefix}-submit`}>
          <Plus aria-hidden="true" className="size-3.5" />
          <span>{saving ? "Logging…" : "Log activity"}</span>
        </Button>
      </div>
    </form>
  );
}
