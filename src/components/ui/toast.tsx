"use client";

import * as React from "react";
import * as ToastPrimitive from "@radix-ui/react-toast";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: "default" | "danger";
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastMessage, "id">) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = React.useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within AppToastProvider");
  }
  return ctx;
}

export function AppToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastMessage[]>([]);

  const pushToast = React.useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = `${String(Date.now())}-${String(Math.random()).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { ...toast, id }]);
  }, []);

  const dismiss = React.useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ pushToast }}>
      <ToastPrimitive.Provider swipeDirection="right" duration={5000}>
        {children}
        {toasts.map((toast) => (
          <ToastPrimitive.Root
            key={toast.id}
            duration={toast.durationMs ?? 5000}
            onOpenChange={(open) => {
              if (!open) dismiss(toast.id);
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
                      dismiss(toast.id);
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
    </ToastContext.Provider>
  );
}
