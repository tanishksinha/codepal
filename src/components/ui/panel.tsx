import * as React from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export type PanelState = "ready" | "loading" | "empty" | "error";

export interface PanelEmptyConfig {
  message: string;
  action?: React.ReactNode;
}

export interface PanelErrorConfig {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export interface PanelProps extends React.HTMLAttributes<HTMLElement> {
  title: string;
  gridArea?: string;
  action?: React.ReactNode;
  state?: PanelState;
  skeleton?: React.ReactNode;
  empty?: PanelEmptyConfig;
  error?: PanelErrorConfig;
  children?: React.ReactNode;
}

export function Panel({
  title,
  gridArea,
  action,
  state = "ready",
  skeleton,
  empty,
  error,
  children,
  className,
  style,
  ...props
}: PanelProps) {
  const headingId = React.useId();

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={state === "loading" ? "true" : undefined}
      style={gridArea ? { ...style, gridArea } : style}
      className={cn(
        "flex min-w-0 flex-col rounded-lg border border-border bg-surface text-text",
        className,
      )}
      {...props}
    >
      <header className="flex min-h-10 items-center justify-between gap-3 border-b border-border px-4 py-2">
        <h2 id={headingId} className="text-sm font-semibold tracking-tight text-text">
          {title}
        </h2>
        {action ? <div className="flex items-center gap-2">{action}</div> : null}
      </header>

      <div className="min-w-0 flex-1 p-4">
        {state === "loading" ? (
          (skeleton ?? (
            <div className="space-y-2" data-testid="default-panel-skeleton">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-4/5" />
              <Skeleton className="h-5 w-3/5" />
            </div>
          ))
        ) : state === "empty" ? (
          <div className="flex flex-col items-start gap-2 rounded-md border border-border bg-surface-2 p-3 font-mono text-sm text-muted">
            <p className="flex items-center gap-2">
              <span aria-hidden="true" className="text-accent">
                $
              </span>
              <span>{empty?.message ?? "Nothing to show."}</span>
            </p>
            {empty?.action ? <div className="mt-1">{empty.action}</div> : null}
          </div>
        ) : state === "error" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger bg-surface-2 p-3 text-sm text-text"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-danger" />
              <span>
                <strong className="font-semibold text-danger">Error: </strong>
                {error?.message ?? "Unable to load panel data."}
              </span>
            </div>
            {error?.onRetry ? (
              <Button type="button" variant="secondary" size="sm" onClick={error.onRetry}>
                <RotateCw aria-hidden="true" />
                <span>{error.retryLabel ?? "Retry"}</span>
              </Button>
            ) : null}
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}
