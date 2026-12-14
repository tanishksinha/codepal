"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Terminal,
  UserCheck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { saveOnboardingProfile } from "@/app/actions/onboarding";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { getCfRankDisplay } from "@/lib/contests/format";
import { cn } from "@/lib/utils";

interface ValidatedCfUser {
  handle: string;
  rating: number | null;
  maxRating: number | null;
  rank: string | null;
  avatar: string | null;
}

interface SyncPollResponse {
  status: "idle" | "running" | "error";
  lastError: string | null;
  progressLine: string | null;
  hasPartialData: boolean;
  cursor: {
    step: "contests" | "user" | "problems" | "submissions" | "done";
    handle: string | null;
    fetched: number;
    contestsCount?: number;
    problemsCount?: number;
  } | null;
}

export interface OnboardingFlowProps {
  providerName: string;
  initialCfHandle: string;
  initialGithubUsername: string;
  initialTimezone: string;
}

type FlowStage = "handle" | "profile" | "syncing";

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "America/Chicago",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function getAvailableTimezones(): string[] {
  const set = new Set<string>(COMMON_TIMEZONES);
  try {
    for (const tz of Intl.supportedValuesOf("timeZone")) {
      set.add(tz);
    }
  } catch {
    // Keep common timezones fallback
  }
  return [...set].sort();
}

export function OnboardingFlow({
  providerName,
  initialCfHandle,
  initialGithubUsername,
  initialTimezone,
}: OnboardingFlowProps) {
  const router = useRouter();
  const [stage, setStage] = React.useState<FlowStage>("handle");

  // Step 2: Codeforces handle live validation
  const [handleInput, setHandleInput] = React.useState(initialCfHandle);
  const [skipCf, setSkipCf] = React.useState(false);
  const [asyncValidation, setAsyncValidation] = React.useState<
    | { handle: string; kind: "loading" }
    | { handle: string; kind: "valid"; user: ValidatedCfUser }
    | { handle: string; kind: "error"; message: string }
    | null
  >(null);

  // Step 3: Timezone + GitHub username
  const [timezones] = React.useState<string[]>(() => getAvailableTimezones());
  const [timezone, setTimezone] = React.useState<string>(() => {
    try {
      const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const list = getAvailableTimezones();
      if (browserTz && initialTimezone === "Asia/Kolkata" && list.includes(browserTz)) {
        return browserTz;
      }
    } catch {
      // Keep server default
    }
    return initialTimezone;
  });
  const [githubUsername, setGithubUsername] = React.useState(initialGithubUsername);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  // First-sync terminal state
  const [syncPoll, setSyncPoll] = React.useState<SyncPollResponse | null>(null);

  const trimmedHandle = handleInput.trim();
  const handleFormatValid = /^[A-Za-z0-9_.-]{3,24}$/.test(trimmedHandle);

  const validationState:
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "valid"; user: ValidatedCfUser }
    | { kind: "error"; message: string } = React.useMemo(() => {
    if (skipCf || trimmedHandle.length === 0) return { kind: "idle" };
    if (!handleFormatValid) {
      return { kind: "error", message: "Use 3–24 characters: letters, digits, _, . or -." };
    }
    if (!asyncValidation || asyncValidation.handle !== trimmedHandle) {
      return { kind: "loading" };
    }
    if (asyncValidation.kind === "valid") {
      return { kind: "valid", user: asyncValidation.user };
    }
    if (asyncValidation.kind === "error") {
      return { kind: "error", message: asyncValidation.message };
    }
    return { kind: "loading" };
  }, [asyncValidation, handleFormatValid, skipCf, trimmedHandle]);

  // Debounced live validation against /api/cf/handle (400 ms)
  React.useEffect(() => {
    if (stage !== "handle" || skipCf || trimmedHandle.length === 0 || !handleFormatValid) {
      return;
    }

    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`/api/cf/handle?h=${encodeURIComponent(trimmedHandle)}`, {
            signal: controller.signal,
          });
          const data = (await res.json()) as Partial<ValidatedCfUser> & { error?: string };
          if (!res.ok) {
            setAsyncValidation({
              handle: trimmedHandle,
              kind: "error",
              message: data.error ?? "Could not verify handle.",
            });
            return;
          }
          setAsyncValidation({
            handle: trimmedHandle,
            kind: "valid",
            user: {
              handle: data.handle ?? trimmedHandle,
              rating: data.rating ?? null,
              maxRating: data.maxRating ?? null,
              rank: data.rank ?? null,
              avatar: data.avatar ?? null,
            },
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
          setAsyncValidation({
            handle: trimmedHandle,
            kind: "error",
            message: "Unable to reach validation endpoint.",
          });
        }
      })();
    }, 400);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [handleFormatValid, skipCf, stage, trimmedHandle]);

  // Poll /api/sync during the terminal-style first-sync stage
  React.useEffect(() => {
    if (stage !== "syncing") return;
    let cancelled = false;
    let navigated = false;

    const poll = async () => {
      try {
        const res = await fetch("/api/sync", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as SyncPollResponse;
        setSyncPoll(data);

        const readyForToday =
          data.status === "idle" ||
          data.status === "error" ||
          (data.hasPartialData &&
            (skipCf || (data.cursor?.fetched ?? 0) > 0 || data.cursor?.step === "done"));

        if (readyForToday && !navigated) {
          navigated = true;
          window.setTimeout(() => {
            if (!cancelled) {
              router.push("/today");
              router.refresh();
            }
          }, 600);
        }
      } catch {
        // Keep polling until user clicks continue or network returns
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [stage, skipCf, router]);

  async function handleFinishProfile(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setSubmitting(true);

    const validatedUser = !skipCf && validationState.kind === "valid" ? validationState.user : null;
    const cleanGithub = githubUsername.trim();

    const result = await saveOnboardingProfile({
      cfHandle: validatedUser ? validatedUser.handle : null,
      cfRating: validatedUser?.rating ?? null,
      cfMaxRating: validatedUser?.maxRating ?? null,
      cfRank: validatedUser?.rank ?? null,
      cfAvatar: validatedUser?.avatar ?? null,
      timezone,
      githubUsername: cleanGithub.length > 0 ? cleanGithub : null,
    });

    setSubmitting(false);
    if (!result.ok) {
      setSubmitError(result.error);
      return;
    }

    setStage("syncing");
  }

  const stepNumber = stage === "handle" ? 2 : stage === "profile" ? 3 : 3;

  return (
    <div data-page="onboarding" className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-xl font-semibold tracking-tight text-text">Welcome to Cockpit</h1>
        <p className="text-sm text-muted">Two minutes of setup, then it stays out of your way.</p>
      </div>

      {/* Step progress bar (Steps 1 to 3 from SPEC section 8.8) */}
      <ol aria-label="Onboarding steps" className="grid grid-cols-3 gap-2 font-mono text-xs">
        <li className="flex items-center gap-2 rounded-md border border-success/50 bg-surface px-3 py-2 text-success">
          <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">1. {providerName}</span>
        </li>
        <li
          aria-current={stepNumber === 2 ? "step" : undefined}
          className={cn(
            "flex items-center gap-2 rounded-md border px-3 py-2",
            stepNumber > 2
              ? "border-success/50 bg-surface text-success"
              : "border-accent bg-surface-2 text-text",
          )}
        >
          {stepNumber > 2 ? (
            <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" />
          ) : null}
          <span className="truncate">2. Codeforces</span>
        </li>
        <li
          aria-current={stepNumber === 3 ? "step" : undefined}
          className={cn(
            "flex items-center gap-2 rounded-md border px-3 py-2",
            stepNumber === 3
              ? "border-accent bg-surface-2 text-text"
              : "border-border bg-surface text-muted",
          )}
        >
          <span className="truncate">3. Profile &amp; sync</span>
        </li>
      </ol>

      {stage === "handle" ? (
        <Panel title="Step 2 — Connect Codeforces">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="cf-handle-input" className="block text-sm font-medium text-text">
                Codeforces handle
              </label>
              <Input
                id="cf-handle-input"
                name="cfHandle"
                autoComplete="off"
                spellCheck={false}
                placeholder="e.g. tourist"
                value={handleInput}
                onChange={(e) => {
                  setSkipCf(false);
                  setHandleInput(e.target.value);
                }}
                aria-describedby="cf-handle-help"
              />
              <p id="cf-handle-help" className="text-xs text-muted">
                Public profile only — used to load upcoming rounds and build your upsolve queue.
              </p>
            </div>

            <div aria-live="polite" className="min-h-16">
              {validationState.kind === "loading" ? (
                <div className="flex items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-3 font-mono text-xs text-muted">
                  <Loader2 aria-hidden="true" className="size-4 animate-spin text-accent" />
                  <span>Validating handle with Codeforces …</span>
                </div>
              ) : null}

              {validationState.kind === "error" ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-md border border-danger bg-surface-2 px-3 py-3 text-xs text-danger"
                >
                  <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                  <span>{validationState.message}</span>
                </div>
              ) : null}

              {validationState.kind === "valid" ? (
                <div
                  data-testid="cf-handle-preview"
                  className="flex items-center justify-between gap-3 rounded-md border border-success/50 bg-surface-2 px-3 py-2.5"
                >
                  <div className="flex items-center gap-3">
                    {validationState.user.avatar ? (
                      // eslint-disable-next-line @next/next/no-img-element -- external Codeforces avatar URL validated by CSP
                      <img
                        src={validationState.user.avatar}
                        alt={`${validationState.user.handle} avatar`}
                        width={40}
                        height={40}
                        className="size-10 rounded-md border border-border object-cover"
                      />
                    ) : (
                      <div className="flex size-10 items-center justify-center rounded-md border border-border bg-surface text-accent">
                        <UserCheck aria-hidden="true" className="size-5" />
                      </div>
                    )}
                    <div>
                      <p className="font-mono text-sm font-semibold text-text">
                        {validationState.user.handle}
                      </p>
                      <p
                        className={cn(
                          "font-mono text-xs capitalize",
                          getCfRankDisplay(validationState.user.rank).tokenClass,
                        )}
                      >
                        {getCfRankDisplay(validationState.user.rank).label}
                      </p>
                    </div>
                  </div>
                  <Badge tone="accent">
                    {validationState.user.rating !== null
                      ? `Rating ${String(validationState.user.rating)}`
                      : "Unrated"}
                  </Badge>
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setSkipCf(true);
                  setStage("profile");
                }}
              >
                No handle yet — skip CP modules
              </Button>

              <Button
                type="button"
                disabled={validationState.kind !== "valid"}
                onClick={() => {
                  setSkipCf(false);
                  setStage("profile");
                }}
              >
                <span>Continue</span>
                <ArrowRight aria-hidden="true" className="size-4" />
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}

      {stage === "profile" ? (
        <Panel title="Step 3 — Confirm timezone and GitHub">
          <form
            onSubmit={(e) => {
              void handleFinishProfile(e);
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label htmlFor="timezone-select" className="block text-sm font-medium text-text">
                Timezone
              </label>
              <select
                id="timezone-select"
                name="timezone"
                value={timezone}
                onChange={(e) => {
                  setTimezone(e.target.value);
                }}
                className="min-h-9 w-full rounded-md border border-border bg-bg px-3 py-1.5 font-mono text-sm text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {timezones.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted">
                Used for local contest start times and daily boundaries.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="github-username-input"
                className="block text-sm font-medium text-text"
              >
                GitHub username <span className="text-muted">(optional)</span>
              </label>
              <Input
                id="github-username-input"
                name="githubUsername"
                autoComplete="username"
                spellCheck={false}
                placeholder="e.g. octocat"
                value={githubUsername}
                onChange={(e) => {
                  setGithubUsername(e.target.value);
                }}
              />
            </div>

            {submitError ? (
              <p role="alert" className="text-xs text-danger">
                {submitError}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setStage("handle");
                }}
                disabled={submitting}
              >
                Back
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                    <span>Starting sync …</span>
                  </>
                ) : (
                  <>
                    <span>Finish &amp; start sync</span>
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </>
                )}
              </Button>
            </div>
          </form>
        </Panel>
      ) : null}

      {stage === "syncing" ? (
        <Panel
          title="First sync"
          action={
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                router.push("/today");
                router.refresh();
              }}
            >
              Open Today
            </Button>
          }
        >
          <div
            data-testid="first-sync-terminal"
            aria-live="polite"
            className="space-y-2 rounded-md border border-border bg-bg p-4 font-mono text-xs text-text"
          >
            <div className="flex items-center gap-2 text-muted">
              <Terminal aria-hidden="true" className="size-3.5 text-accent" />
              <span>cockpit sync --source codeforces</span>
            </div>

            <p className="text-text">
              <span className="text-accent">$ </span>
              fetching upcoming contests …{" "}
              {syncPoll?.cursor?.contestsCount !== undefined ? (
                <span className="text-success">
                  ok ({String(syncPoll.cursor.contestsCount)} rounds)
                </span>
              ) : (
                <span className="text-muted">running</span>
              )}
            </p>

            {!skipCf ? (
              <>
                <p className="text-text">
                  <span className="text-accent">$ </span>
                  {syncPoll?.progressLine ?? "initializing sync job …"}
                </p>

                {syncPoll?.cursor && syncPoll.cursor.fetched > 0 ? (
                  <p className="text-success">
                    <span className="text-accent">$ </span>
                    partial queue ready — opening Today while remaining history finishes in
                    background
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-success">
                <span className="text-accent">$ </span>
                Codeforces handle skipped — ready to open Today
              </p>
            )}

            {syncPoll?.status === "error" ? (
              <p className="text-warning">
                <span className="text-accent">$ </span>
                Codeforces returned an error ({syncPoll.lastError ?? "unavailable"}). You can open
                Today now and retry later.
              </p>
            ) : null}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
