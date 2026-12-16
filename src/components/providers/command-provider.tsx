"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import type { UpsolveItemView } from "@/lib/db/queries";
import type { PalettePayload } from "@/lib/db/trio";
import { PALETTE_QUERY_KEY } from "@/lib/query-keys";
import {
  advanceChordState,
  INITIAL_CHORD_STATE,
  isEditableTarget,
  type ChordState,
} from "@/lib/shortcuts";

export interface FocusedUpsolveContext {
  item: UpsolveItemView;
  onSnooze: (days: 1 | 3 | 7) => void | Promise<void>;
  onMarkSolved: () => void | Promise<void>;
  onDismiss: () => void | Promise<void>;
  onOpen: () => void;
}

interface CommandCenterContextValue {
  paletteOpen: boolean;
  setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  shortcutsOpen: boolean;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  logActivityOpen: boolean;
  setLogActivityOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isOverlayOpen: boolean;
  focusedUpsolve: FocusedUpsolveContext | null;
  setFocusedUpsolve: (ctx: FocusedUpsolveContext | null) => void;
  preloadOverlays: () => void;
}

const CommandCenterContext = React.createContext<CommandCenterContextValue | null>(null);

export function useCommandCenter(): CommandCenterContextValue {
  const ctx = React.useContext(CommandCenterContext);
  if (!ctx) {
    throw new Error("useCommandCenter must be used inside CommandProvider");
  }
  return ctx;
}

const loadCommandPalette = () => import("@/components/shell/command-palette");
const loadShortcutHelpSheet = () => import("@/components/shell/shortcut-help-sheet");

const LazyCommandPalette = dynamic(() => loadCommandPalette().then((mod) => mod.CommandPalette), {
  ssr: false,
});

const LazyShortcutHelpSheet = dynamic(
  () => loadShortcutHelpSheet().then((mod) => mod.ShortcutHelpSheet),
  { ssr: false },
);

const LazyLogActivityDialog = dynamic(
  () =>
    import("@/components/features/activity/log-activity-dialog").then(
      (mod) => mod.LogActivityDialog,
    ),
  { ssr: false },
);

async function fetchPaletteDataForCache(): Promise<PalettePayload> {
  const res = await fetch("/api/palette", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Palette prefetch failed (${String(res.status)})`);
  }
  return (await res.json()) as PalettePayload;
}

export function CommandProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();

  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const [logActivityOpen, setLogActivityOpen] = React.useState(false);
  const [overlaysPreloaded, setOverlaysPreloaded] = React.useState(false);
  const [focusedEntry, setFocusedEntry] = React.useState<{
    pathname: string;
    ctx: FocusedUpsolveContext;
  } | null>(null);

  const chordRef = React.useRef<ChordState>(INITIAL_CHORD_STATE);
  const preloadedRef = React.useRef(false);

  const setFocusedUpsolve = React.useCallback(
    (ctx: FocusedUpsolveContext | null) => {
      setFocusedEntry(ctx ? { pathname, ctx } : null);
    },
    [pathname],
  );

  const focusedUpsolve = focusedEntry?.pathname === pathname ? focusedEntry.ctx : null;

  const preloadOverlays = React.useCallback(() => {
    if (preloadedRef.current) return;
    preloadedRef.current = true;
    void Promise.all([loadCommandPalette(), loadShortcutHelpSheet()]).then(() => {
      setOverlaysPreloaded(true);
    });
    void queryClient
      .query({
        queryKey: PALETTE_QUERY_KEY,
        queryFn: fetchPaletteDataForCache,
        staleTime: 60_000,
      })
      .catch(() => undefined);
  }, [queryClient]);

  // Preload lazy palette & shortcut sheet chunks + prefetch palette data when browser is idle after load.
  React.useEffect(() => {
    let idleId: number | null = null;
    let timerId: number | null = null;

    const scheduleIdlePreload = () => {
      if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(
          () => {
            preloadOverlays();
          },
          { timeout: 500 },
        );
      } else {
        timerId = window.setTimeout(() => {
          preloadOverlays();
        }, 100);
      }
    };

    if (document.readyState === "complete") {
      timerId = window.setTimeout(scheduleIdlePreload, 100);
      return () => {
        if (idleId !== null && typeof window.cancelIdleCallback === "function") {
          window.cancelIdleCallback(idleId);
        }
        if (timerId !== null) window.clearTimeout(timerId);
      };
    }

    const onLoad = () => {
      timerId = window.setTimeout(scheduleIdlePreload, 100);
    };
    window.addEventListener("load", onLoad, { once: true });
    return () => {
      window.removeEventListener("load", onLoad);
      if (idleId !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [preloadOverlays]);

  // Global keyboard shortcuts (SPEC section 8.6):
  // Ctrl/Cmd+K palette; g then t/c/u/h/a/s navigate; ? shortcuts; / page search; Esc close.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Ctrl/Cmd+K toggles Command Palette
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        preloadOverlays();
        chordRef.current = INITIAL_CHORD_STATE;
        flushSync(() => {
          setShortcutsOpen(false);
          setPaletteOpen((prev) => !prev);
        });
        return;
      }

      if (event.key === "Escape") {
        chordRef.current = INITIAL_CHORD_STATE;
        if (paletteOpen) {
          setPaletteOpen(false);
        } else if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (logActivityOpen) {
          setLogActivityOpen(false);
        }
        return;
      }

      // Suppress all unmodified single-key shortcuts while typing in a field or while a dialog is open.
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (paletteOpen || shortcutsOpen || logActivityOpen) return;

      if (event.key === "?") {
        event.preventDefault();
        preloadOverlays();
        chordRef.current = INITIAL_CHORD_STATE;
        setShortcutsOpen(true);
        return;
      }

      if (event.key === "/") {
        const searchEl = document.querySelector<HTMLElement>('[data-page-search="true"]');
        if (searchEl) {
          event.preventDefault();
          chordRef.current = INITIAL_CHORD_STATE;
          searchEl.focus();
        }
        return;
      }

      const transition = advanceChordState(chordRef.current, event.key, Date.now());
      chordRef.current = transition.state;
      if (transition.route) {
        event.preventDefault();
        router.push(transition.route);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [logActivityOpen, paletteOpen, preloadOverlays, router, shortcutsOpen]);

  const isOverlayOpen = paletteOpen || shortcutsOpen || logActivityOpen;
  const shouldRenderOverlays = overlaysPreloaded || paletteOpen || shortcutsOpen;

  const value = React.useMemo<CommandCenterContextValue>(
    () => ({
      paletteOpen,
      setPaletteOpen,
      shortcutsOpen,
      setShortcutsOpen,
      logActivityOpen,
      setLogActivityOpen,
      isOverlayOpen,
      focusedUpsolve,
      setFocusedUpsolve,
      preloadOverlays,
    }),
    [
      paletteOpen,
      shortcutsOpen,
      logActivityOpen,
      isOverlayOpen,
      focusedUpsolve,
      setFocusedUpsolve,
      preloadOverlays,
    ],
  );

  return (
    <CommandCenterContext.Provider value={value}>
      {children}
      {shouldRenderOverlays ? <LazyCommandPalette /> : null}
      {shortcutsOpen ? <LazyShortcutHelpSheet /> : null}
      {logActivityOpen ? (
        <LazyLogActivityDialog open={logActivityOpen} onOpenChange={setLogActivityOpen} />
      ) : null}
    </CommandCenterContext.Provider>
  );
}
