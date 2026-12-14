"use client";

import * as ToastPrimitive from "@radix-ui/react-toast";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ToastMessage } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

export interface ToastViewportLayerProps {
  toasts: readonly ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastViewportLayer({ toasts, onDismiss }: ToastViewportLayerProps) {
  return (
    <ToastPrimitive.Provider swipeDirection="right" duration={5000}>
      {toasts.map((toast) => (
        <ToastPrimitive.Root
          key={toast.id}
          duration={toast.durationMs ?? 5000}
          onOpenChange={(open) => {
            if (!open) onDismiss(toast.id);
          }}
          className={cn(
            "flex items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3 text-sm text-text",
            toast.variant === "danger" ? "border-danger" : "border-border-strong",
          )}
        >
          <div className="min-w-0 flex-1">
            <ToastPrimitive.Title className="font-medium text-text">
              {toast.title}
            </ToastPrimitive.Title>
            {toast.description ? (
              <ToastPrimitive.Description className="mt-0.5 text-xs text-muted">
                {toast.description}
              </ToastPrimitive.Description>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {toast.actionLabel && toast.onAction ? (
              <ToastPrimitive.Action altText={toast.actionLabel} asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    toast.onAction?.();
                    onDismiss(toast.id);
                  }}
                >
                  {toast.actionLabel}
                </Button>
              </ToastPrimitive.Action>
            ) : null}
            <ToastPrimitive.Close asChild>
              <button
                type="button"
                aria-label="Dismiss notification"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-text"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </ToastPrimitive.Close>
          </div>
        </ToastPrimitive.Root>
      ))}

      <ToastPrimitive.Viewport className="fixed right-4 bottom-20 z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none md:bottom-4" />
    </ToastPrimitive.Provider>
  );
}
