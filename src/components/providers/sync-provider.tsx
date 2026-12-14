"use client";

import * as React from "react";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CommandProvider } from "@/components/providers/command-provider";
import { AppToastProvider, useToast } from "@/components/ui/toast";
import { PALETTE_QUERY_KEY } from "@/lib/query-keys";

export interface ClientSyncState {
  status: "idle" | "running" | "error";
  lastSyncedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  progressLine: string | null;
}

interface SyncContextValue {
  syncState: ClientSyncState;
  timezone: string;
  cfHandle: string | null;
  isOffline: boolean;
  justCompleted: boolean;
  cooldownSeconds: number;
  triggerManualSync: () => Promise<void>;
}

const SyncContext = React.createContext<SyncContextValue | null>(null);

export function useSyncStatus(): SyncContextValue {
  const ctx = React.useContext(SyncContext);
  if (!ctx) {
    throw new Error("useSyncStatus must be used inside AppProviders");
  }
  return ctx;
}

interface SyncProviderInnerProps {
  initialSyncState: ClientSyncState;
  timezone: string;
  cfHandle: string | null;
  children: React.ReactNode;
}

function SyncProviderInner({
  initialSyncState,
  timezone,
  cfHandle,
  children,
}: SyncProviderInnerProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [syncState, setSyncState] = React.useState<ClientSyncState>(initialSyncState);
  const [isOffline, setIsOffline] = React.useState<boolean>(false);
  const [justCompleted, setJustCompleted] = React.useState<boolean>(false);
  const [cooldownSeconds, setCooldownSeconds] = React.useState<number>(0);
  const prevStatusRef = React.useRef<ClientSyncState["status"]>(initialSyncState.status);
  const lastFetchedRef = React.useRef<number>(0);

  // Sync with browser online/offline state and TanStack onlineManager.
  React.useEffect(() => {
    const updateOnline = () => {
      const online = typeof navigator === "undefined" ? true : navigator.onLine;
      setIsOffline(!online);
      onlineManager.setOnline(online);
    };
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  // Cooldown countdown tick.
  React.useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [cooldownSeconds]);

  // Lazy sync on app open (non-blocking).
  React.useEffect(() => {
    if (isOffline) return;
    let cancelled = false;

    async function kickLazySync() {
      try {
        const res = await fetch("/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "lazy" }),
        });
        if (cancelled) return;
        if (res.status === 202) {
          setSyncState((prev) => ({ ...prev, status: "running" }));
        }
      } catch {
        if (!cancelled && typeof navigator !== "undefined" && !navigator.onLine) {
          setIsOffline(true);
        }
      }
    }

    void kickLazySync();
    return () => {
      cancelled = true;
    };
  }, [isOffline]);

  // Poll /api/sync while running, refreshing RSC data on page progress and completion.
  React.useEffect(() => {
    if (syncState.status !== "running" || isOffline) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const res = await fetch("/api/sync", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          status: "idle" | "running" | "error";
          lastSyncedAt: string | null;
          lastSuccessAt: string | null;
          lastError: string | null;
          progressLine: string | null;
          cursor?: { fetched?: number } | null;
        };

        const fetched = data.cursor?.fetched ?? 0;
        const nextState: ClientSyncState = {
          status: data.status,
          lastSyncedAt: data.lastSyncedAt,
          lastSuccessAt: data.lastSuccessAt,
          lastError: data.lastError,
          progressLine: data.progressLine,
        };
        setSyncState(nextState);

        if (fetched > lastFetchedRef.current) {
          lastFetchedRef.current = fetched;
          router.refresh();
        }

        if (prevStatusRef.current === "running" && data.status === "idle") {
          setJustCompleted(true);
          void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
          router.refresh();
          window.setTimeout(() => {
            setJustCompleted(false);
          }, 1200);
        }
        prevStatusRef.current = data.status;
      } catch {
        if (!cancelled && typeof navigator !== "undefined" && !navigator.onLine) {
          setIsOffline(true);
        }
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [syncState.status, isOffline, queryClient, router]);

  const triggerManualSync = React.useCallback(async () => {
    if (isOffline) {
      pushToast({
        title: "You're offline",
        description: "Reconnect to sync fresh Codeforces data.",
        variant: "danger",
      });
      return;
    }

    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "manual" }),
      });

      if (res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as { retryAfterSeconds?: number };
        const wait = data.retryAfterSeconds ?? 60;
        setCooldownSeconds(wait);
        pushToast({
          title: `Sync cooling down (${String(wait)}s)`,
          description: "Codeforces allows one manual sync per minute.",
        });
        return;
      }

      if (res.status === 202) {
        prevStatusRef.current = "running";
        setSyncState((prev) => ({ ...prev, status: "running" }));
        setCooldownSeconds(60);
        return;
      }

      pushToast({
        title: "Sync could not start",
        description: "Please try again in a moment.",
        variant: "danger",
      });
    } catch {
      setIsOffline(true);
    }
  }, [isOffline, pushToast]);

  return (
    <SyncContext.Provider
      value={{
        syncState,
        timezone,
        cfHandle,
        isOffline,
        justCompleted,
        cooldownSeconds,
        triggerManualSync,
      }}
    >
      {children}
    </SyncContext.Provider>
  );
}

export interface AppProvidersProps {
  initialSyncState: ClientSyncState;
  timezone: string;
  cfHandle: string | null;
  children: React.ReactNode;
}

export function AppProviders({
  initialSyncState,
  timezone,
  cfHandle,
  children,
}: AppProvidersProps) {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 10 * 60_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AppToastProvider>
        <SyncProviderInner
          initialSyncState={initialSyncState}
          timezone={timezone}
          cfHandle={cfHandle}
        >
          <CommandProvider>{children}</CommandProvider>
        </SyncProviderInner>
      </AppToastProvider>
    </QueryClientProvider>
  );
}
