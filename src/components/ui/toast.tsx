"use client";

import * as React from "react";
import dynamic from "next/dynamic";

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

const LazyToastViewportLayer = dynamic(
  () => import("@/components/ui/toast-viewport").then((m) => m.ToastViewportLayer),
  { ssr: false },
);

export function useToast(): ToastContextValue {
  const ctx = React.useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within AppToastProvider");
  }
  return ctx;
}

export function AppToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastMessage[]>([]);
  const [mounted, setMounted] = React.useState(false);

  const pushToast = React.useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = `${String(Date.now())}-${String(Math.random()).slice(2, 7)}`;
    setMounted(true);
    setToasts((prev) => [...prev.slice(-2), { ...toast, id }]);
  }, []);

  const dismiss = React.useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      {mounted ? <LazyToastViewportLayer toasts={toasts} onDismiss={dismiss} /> : null}
    </ToastContext.Provider>
  );
}
