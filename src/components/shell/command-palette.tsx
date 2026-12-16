"use client";

import * as React from "react";
import { Command } from "cmdk";
import {
  Activity,
  Bell,
  CalendarClock,
  Check,
  Clock,
  Download,
  ExternalLink,
  Eye,
  Flame,
  GraduationCap,
  Keyboard,
  KeyRound,
  Link2,
  ListTodo,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Trophy,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toggleExamMode } from "@/app/actions/activity";
import { sendTestToAllEnabledChannels } from "@/app/actions/reminders";
import { rotatePersonalIcsToken, setShowTrioTags } from "@/app/actions/trio";
import { useCommandCenter } from "@/components/providers/command-provider";
import { useSyncStatus } from "@/components/providers/sync-provider";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import type { DailyTrioBundle, PalettePayload } from "@/lib/db/trio";
import { PALETTE_QUERY_KEY, TRIO_QUERY_KEY } from "@/lib/query-keys";
import {
  filterAndRankPaletteItems,
  recordRecentPaletteId,
  type PaletteCommandItem,
} from "@/lib/palette";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const RECENTS_STORAGE_KEY = "cockpit_palette_recents_v1";

interface ExecutablePaletteItem extends PaletteCommandItem {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  run: () => void | Promise<void>;
}

function readStoredRecents(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string").slice(0, 6);
  } catch {
    return [];
  }
}

function writeStoredRecents(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export async function fetchPalettePayload(): Promise<PalettePayload> {
  const res = await fetch("/api/palette", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Palette fetch failed (${String(res.status)})`);
  }
  return (await res.json()) as PalettePayload;
}

export function CommandPalette() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { triggerManualSync } = useSyncStatus();
  const { paletteOpen, setPaletteOpen, setShortcutsOpen, setLogActivityOpen, focusedUpsolve } =
    useCommandCenter();

  const [query, setQuery] = React.useState("");
  const [recentIds, setRecentIds] = React.useState<string[]>(() => readStoredRecents());
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setQuery("");
      }
      setPaletteOpen(nextOpen);
    },
    [setPaletteOpen],
  );

  // Focus input immediately when dialog opens.
  React.useEffect(() => {
    if (!paletteOpen) return;
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
    };
  }, [paletteOpen]);

  const { data: paletteData } = useQuery<PalettePayload>({
    queryKey: PALETTE_QUERY_KEY,
    queryFn: fetchPalettePayload,
    staleTime: 60_000,
    enabled: paletteOpen,
  });

  const allItems = React.useMemo<ExecutablePaletteItem[]>(() => {
    const navigateTo = (href: string) => () => {
      router.push(href);
    };

    const items: ExecutablePaletteItem[] = [
      // Focused row verbs (SPEC section 8.6: typing a verb like snooze shows focused row actions)
      ...(focusedUpsolve
        ? [
            {
              id: `focused:snooze-1d:${focusedUpsolve.item.id}`,
              group: "focused" as const,
              title: `Snooze ${focusedUpsolve.item.problemIndex}. ${focusedUpsolve.item.problemName} (1 day)`,
              subtitle: "Focused upsolve row",
              shortcut: "s",
              aliases: ["snooze"],
              keywords: ["snooze", "1d", "delay", "hide", focusedUpsolve.item.problemName],
              icon: Clock,
              run: () => focusedUpsolve.onSnooze(1),
            },
            {
              id: `focused:snooze-3d:${focusedUpsolve.item.id}`,
              group: "focused" as const,
              title: `Snooze ${focusedUpsolve.item.problemIndex}. ${focusedUpsolve.item.problemName} (3 days)`,
              subtitle: "Focused upsolve row",
              aliases: ["snooze"],
              keywords: ["snooze", "3d", "delay"],
              icon: Clock,
              run: () => focusedUpsolve.onSnooze(3),
            },
            {
              id: `focused:solve:${focusedUpsolve.item.id}`,
              group: "focused" as const,
              title: `Mark ${focusedUpsolve.item.problemIndex}. ${focusedUpsolve.item.problemName} solved`,
              subtitle: "Focused upsolve row",
              aliases: ["solve", "done"],
              keywords: ["solve", "complete", "check"],
              icon: Check,
              run: () => focusedUpsolve.onMarkSolved(),
            },
            {
              id: `focused:dismiss:${focusedUpsolve.item.id}`,
              group: "focused" as const,
              title: `Dismiss ${focusedUpsolve.item.problemIndex}. ${focusedUpsolve.item.problemName}`,
              subtitle: "Focused upsolve row",
              shortcut: "d",
              aliases: ["dismiss"],
              keywords: ["dismiss", "remove", "skip"],
              icon: Trash2,
              run: () => focusedUpsolve.onDismiss(),
            },
            {
              id: `focused:open:${focusedUpsolve.item.id}`,
              group: "focused" as const,
              title: `Open ${focusedUpsolve.item.problemIndex}. ${focusedUpsolve.item.problemName} on Codeforces`,
              subtitle: "Focused upsolve row",
              shortcut: "o",
              aliases: ["open"],
              keywords: ["open", "codeforces", "view"],
              icon: ExternalLink,
              run: () => {
                focusedUpsolve.onOpen();
              },
            },
          ]
        : []),

      // Navigate
      {
        id: "nav:today",
        group: "navigate",
        title: "Today",
        subtitle: "Next action, Daily Trio, top queue",
        shortcut: "g t",
        aliases: ["today", "home"],
        keywords: ["dashboard", "trio"],
        icon: Flame,
        run: navigateTo("/today"),
      },
      {
        id: "nav:contests",
        group: "navigate",
        title: "Contests",
        subtitle: "Upcoming Codeforces rounds",
        shortcut: "g c",
        aliases: ["cf", "contests"],
        keywords: ["codeforces", "radar", "calendar"],
        icon: CalendarClock,
        run: navigateTo("/contests"),
      },
      {
        id: "nav:upsolve",
        group: "navigate",
        title: "Upsolve",
        subtitle: "Pending contest problems",
        shortcut: "g u",
        aliases: ["upsolve", "queue"],
        keywords: ["problems", "owed"],
        icon: ListTodo,
        run: navigateTo("/upsolve"),
      },
      {
        id: "nav:hackathons",
        group: "navigate",
        title: "Hackathons",
        subtitle: "Opportunity tracker",
        shortcut: "g h",
        aliases: ["hk", "hackathons"],
        keywords: ["events", "deadlines"],
        icon: Trophy,
        run: navigateTo("/hackathons"),
      },
      {
        id: "nav:activity",
        group: "navigate",
        title: "Activity",
        subtitle: "Builder activity view",
        shortcut: "g a",
        aliases: ["activity"],
        keywords: ["heatmap", "streak"],
        icon: Activity,
        run: navigateTo("/activity"),
      },
      {
        id: "nav:settings",
        group: "navigate",
        title: "Settings",
        subtitle: "Daily Trio & calendar preferences",
        shortcut: "g s",
        aliases: ["settings", "prefs"],
        keywords: ["preferences", "config", "tags"],
        icon: Settings,
        run: navigateTo("/settings"),
      },

      // Actions (implemented Phase 1/2 capabilities only — no stubs)
      {
        id: "action:log-activity",
        group: "actions",
        title: "Log activity",
        subtitle: "Record study, exam prep, project work, or reading (1-3 pts)",
        aliases: ["log"],
        keywords: ["activity", "manual", "streak", "study", "points"],
        icon: Plus,
        run: () => {
          setLogActivityOpen(true);
        },
      },
      {
        id: "action:toggle-exam-mode",
        group: "actions",
        title: "Toggle exam mode",
        subtitle: "Pause or resume streak protection (auto-ends after 60 days)",
        aliases: ["exam"],
        keywords: ["exam", "streak", "pause", "protection", "vacation"],
        icon: GraduationCap,
        run: async () => {
          const res = await toggleExamMode();
          if (!res.ok) {
            pushToast({
              title: "Could not update exam mode",
              description: res.error,
              variant: "danger",
            });
            return;
          }
          pushToast({
            title: res.active ? "Exam mode on (auto-ends after 60 days)" : "Exam mode turned off",
          });
          router.refresh();
        },
      },
      {
        id: "action:sync-now",
        group: "actions",
        title: "Sync now",
        subtitle: "Fetch fresh Codeforces contests and submissions",
        aliases: ["sync"],
        keywords: ["refresh", "codeforces", "update"],
        icon: RefreshCw,
        run: async () => {
          await triggerManualSync();
        },
      },
      {
        id: "action:ics-next",
        group: "actions",
        title: "Download next contest (.ics)",
        subtitle: paletteData?.nextContestName ?? "Download upcoming round calendar invite",
        aliases: ["ics"],
        keywords: ["calendar", "download", "contest", "invite"],
        icon: Download,
        run: () => {
          if (!paletteData?.nextContestId) {
            pushToast({
              title: "No upcoming contest found",
              description: "Sync Codeforces to load upcoming rounds.",
            });
            return;
          }
          const link = document.createElement("a");
          link.href = `/api/ics/contest/${String(paletteData.nextContestId)}`;
          link.download = `cf-${String(paletteData.nextContestId)}.ics`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          pushToast({
            title: "Downloading contest invite",
            description: paletteData.nextContestName ?? undefined,
          });
        },
      },
      {
        id: "action:rotate-ics",
        group: "actions",
        title: "Rotate calendar token",
        subtitle: "Generate a fresh personal .ics feed URL",
        aliases: ["rotate"],
        keywords: ["calendar", "ics", "token", "feed", "security"],
        icon: KeyRound,
        run: async () => {
          const res = await rotatePersonalIcsToken();
          if (!res.ok) {
            pushToast({
              title: "Could not rotate calendar token",
              description: res.error,
              variant: "danger",
            });
            return;
          }
          pushToast({
            title: "Calendar feed token rotated",
            description: "Previous feed URLs are now revoked.",
          });
          router.refresh();
        },
      },
      {
        id: "action:toggle-trio-tags",
        group: "actions",
        title: "Toggle Daily Trio tags",
        subtitle: paletteData?.showTrioTags
          ? "Currently visible — hide to avoid spoilers"
          : "Currently hidden — show problem tags",
        aliases: ["tags"],
        keywords: ["trio", "spoilers", "visibility", "hide", "show"],
        icon: Eye,
        run: async () => {
          const cachedTrio = queryClient.getQueryData<DailyTrioBundle>(TRIO_QUERY_KEY);
          const current = cachedTrio?.showTrioTags ?? paletteData?.showTrioTags ?? false;
          const next = !current;
          if (cachedTrio) {
            queryClient.setQueryData<DailyTrioBundle>(TRIO_QUERY_KEY, {
              ...cachedTrio,
              showTrioTags: next,
            });
          }
          const res = await setShowTrioTags({ showTrioTags: next });
          if (!res.ok) {
            if (cachedTrio) {
              queryClient.setQueryData(TRIO_QUERY_KEY, cachedTrio);
            }
            pushToast({
              title: "Could not update Trio tag setting",
              description: res.error,
              variant: "danger",
            });
            return;
          }
          void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
          pushToast({ title: next ? "Daily Trio tags shown" : "Daily Trio tags hidden" });
          router.refresh();
        },
      },
      {
        id: "action:notification-settings",
        group: "actions",
        title: "Notification settings",
        subtitle: "Configure Telegram, Discord, email, push, and quiet hours",
        aliases: ["notifications", "reminders"],
        keywords: ["telegram", "discord", "email", "push", "alerts", "quiet"],
        icon: Bell,
        run: navigateTo("/settings#notifications"),
      },
      {
        id: "action:send-test-reminder",
        group: "actions",
        title: "Send test reminder",
        subtitle: "Send a test message to all active notification channels",
        aliases: ["test"],
        keywords: ["reminder", "notification", "ping", "telegram", "discord"],
        icon: Send,
        run: async () => {
          const res = await sendTestToAllEnabledChannels();
          if (!res.ok) {
            pushToast({
              title: "Could not send test reminder",
              description: res.error,
              variant: "danger",
            });
            return;
          }
          pushToast({
            title: `Test reminder sent (${String(res.sentCount)}/${String(res.totalCount)})`,
            description: "Check your configured notification channels.",
          });
        },
      },
      {
        id: "action:add-hackathon-link",
        group: "actions",
        title: "Add hackathon by link",
        subtitle: "Unfurl an Unstop, Devfolio, or event URL onto your board",
        aliases: ["add", "unfurl"],
        keywords: ["hackathon", "link", "unstop", "devfolio", "card", "board"],
        icon: Link2,
        run: navigateTo("/hackathons?add=link"),
      },
      {
        id: "action:export-data",
        group: "actions",
        title: "Export my data",
        subtitle: "Download all your Cockpit data as JSON (masked hints, no calendar token)",
        aliases: ["export"],
        keywords: ["export", "json", "download", "backup", "data"],
        icon: Download,
        run: () => {
          const link = document.createElement("a");
          link.href = "/api/export";
          link.download = "";
          document.body.appendChild(link);
          link.click();
          link.remove();
          pushToast({
            title: "Exporting your data",
            description: "Your JSON download will start shortly.",
          });
        },
      },
      {
        id: "action:shortcuts",
        group: "actions",
        title: "Keyboard shortcuts",
        subtitle: "View all global, navigation, and list keys",
        shortcut: "?",
        aliases: ["shortcuts", "keys", "help"],
        keywords: ["keyboard", "reference", "hotkeys"],
        icon: Keyboard,
        run: () => {
          setShortcutsOpen(true);
        },
      },
    ];

    // Search: Daily Trio
    for (const trioItem of paletteData?.trioItems ?? []) {
      items.push({
        id: `search:trio:${trioItem.slot}`,
        group: "search",
        title: trioItem.title,
        subtitle: trioItem.subtitle,
        aliases: [],
        keywords: ["trio", trioItem.slot, ...trioItem.tags],
        icon: Sparkles,
        run: () => {
          window.open(trioItem.url, "_blank", "noopener,noreferrer");
        },
      });
    }

    // Search: Upsolve items
    for (const item of paletteData?.upsolveItems ?? []) {
      items.push({
        id: `search:upsolve:${item.id}`,
        group: "search",
        title: `${item.problemIndex}. ${item.problemName}`,
        subtitle: `${item.contestName}${item.rating !== null ? ` · ${String(item.rating)}` : " · unrated"}`,
        aliases: [],
        keywords: ["upsolve", item.problemIndex, String(item.contestId), ...item.tags],
        icon: ListTodo,
        run: () => {
          window.open(
            `https://codeforces.com/contest/${String(item.contestId)}/problem/${encodeURIComponent(item.problemIndex)}`,
            "_blank",
            "noopener,noreferrer",
          );
        },
      });
    }

    // Search: Hackathon cards
    for (const card of paletteData?.hackathonCards ?? []) {
      items.push({
        id: `search:hackathon:${card.id}`,
        group: "search",
        title: card.title,
        subtitle: `Hackathon · ${card.status} · ${card.mode}`,
        aliases: [],
        keywords: ["hackathon", "hk", card.status, card.mode],
        icon: Trophy,
        run: navigateTo(`/hackathons?card=${encodeURIComponent(card.id)}`),
      });
    }

    // Search: Upcoming contests
    for (const contest of paletteData?.contests ?? []) {
      items.push({
        id: `search:contest:${String(contest.id)}`,
        group: "search",
        title: contest.name,
        subtitle: `Upcoming contest · #${String(contest.id)}`,
        aliases: [],
        keywords: ["contest", "codeforces", String(contest.id)],
        icon: CalendarClock,
        run: () => {
          window.open(
            `https://codeforces.com/contests/${String(contest.id)}`,
            "_blank",
            "noopener,noreferrer",
          );
        },
      });
    }

    return items;
  }, [
    focusedUpsolve,
    paletteData,
    pushToast,
    queryClient,
    router,
    setLogActivityOpen,
    setShortcutsOpen,
    triggerManualSync,
  ]);

  const rankedItems = React.useMemo(
    () => filterAndRankPaletteItems(allItems, query, recentIds),
    [allItems, query, recentIds],
  );

  const isSearching = query.trim().length > 0;
  const recentSet = React.useMemo(() => new Set(recentIds), [recentIds]);

  const grouped = React.useMemo(() => {
    const recent: ExecutablePaletteItem[] = [];
    const focused: ExecutablePaletteItem[] = [];
    const navigate: ExecutablePaletteItem[] = [];
    const actions: ExecutablePaletteItem[] = [];
    const search: ExecutablePaletteItem[] = [];

    for (const item of rankedItems) {
      if (!isSearching && recentSet.has(item.id) && item.group !== "focused") {
        recent.push(item);
        continue;
      }
      if (item.group === "focused") focused.push(item);
      else if (item.group === "navigate") navigate.push(item);
      else if (item.group === "actions") actions.push(item);
      else search.push(item);
    }

    return {
      recent,
      focused,
      navigate,
      actions,
      search: isSearching ? search.slice(0, 12) : search.slice(0, 6),
    };
  }, [isSearching, rankedItems, recentSet]);

  function executeItem(item: ExecutablePaletteItem) {
    if (item.group !== "focused") {
      const nextRecents = recordRecentPaletteId(recentIds, item.id);
      setRecentIds(nextRecents);
      writeStoredRecents(nextRecents);
    }
    setQuery("");
    setPaletteOpen(false);
    void item.run();
  }

  function renderGroup(heading: string, list: ExecutablePaletteItem[]) {
    if (list.length === 0) return null;
    return (
      <Command.Group
        key={heading}
        heading={heading}
        className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-muted [&_[cmdk-group-heading]]:uppercase"
      >
        {list.map((item) => {
          const Icon = item.icon;
          return (
            <Command.Item
              key={item.id}
              value={item.id}
              onSelect={() => {
                executeItem(item);
              }}
              className="mx-1.5 flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2 text-sm text-text transition-colors outline-none data-[selected=true]:bg-surface-2 data-[selected=true]:text-text"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Icon aria-hidden={true} className="size-4 shrink-0 text-accent" />
                <div className="min-w-0">
                  <div className="truncate font-medium text-text">{item.title}</div>
                  {item.subtitle ? (
                    <div className="truncate text-xs text-muted">{item.subtitle}</div>
                  ) : null}
                </div>
              </div>
              {item.shortcut ? (
                <kbd className="shrink-0 rounded-sm border border-border bg-bg px-1.5 py-0.5 font-mono text-xs text-muted">
                  {item.shortcut}
                </kbd>
              ) : null}
            </Command.Item>
          );
        })}
      </Command.Group>
    );
  }

  return (
    <Dialog open={paletteOpen} onOpenChange={handleOpenChange}>
      <DialogContent hideClose data-testid="command-palette-dialog" className="p-0">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Navigate pages, run actions, or search upsolve items, contests, and Daily Trio problems.
        </DialogDescription>

        <Command shouldFilter={false} loop className="flex flex-col">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
            <span
              aria-hidden="true"
              className="inline-flex shrink-0 items-center font-mono text-sm font-semibold text-accent"
            >
              <span>&gt;</span>
              <span className="animate-caret">_</span>
            </span>
            <Command.Input
              ref={inputRef}
              value={query}
              onValueChange={setQuery}
              placeholder="Type a command, alias (cf, upsolve, hk, ics), or search…"
              aria-label="Command palette search"
              data-testid="command-palette-input"
              className="w-full bg-transparent text-sm text-text placeholder:text-muted focus:outline-none"
            />
            <kbd className="hidden shrink-0 rounded-sm border border-border bg-bg px-1.5 py-0.5 font-mono text-xs text-muted sm:inline-block">
              Esc
            </kbd>
          </div>

          <Command.List className="max-h-[min(60vh,420px)] overflow-y-auto py-1.5">
            <Command.Empty className="px-4 py-6 text-center font-mono text-xs text-muted">
              <span className="text-accent">$ </span>No matching commands or items.
            </Command.Empty>

            {isSearching ? (
              <>
                {renderGroup("Focused row", grouped.focused)}
                {renderGroup("Navigate", grouped.navigate)}
                {renderGroup("Actions", grouped.actions)}
                {renderGroup("Search", grouped.search)}
              </>
            ) : (
              <>
                {renderGroup("Recent", grouped.recent)}
                {renderGroup("Focused row", grouped.focused)}
                {renderGroup("Navigate", grouped.navigate)}
                {renderGroup("Actions", grouped.actions)}
                {renderGroup("Search", grouped.search)}
              </>
            )}
          </Command.List>

          <div className="flex items-center justify-between border-t border-border bg-bg/50 px-3 py-1.5 font-mono text-xs text-muted">
            <span>↑↓ move · Enter select · ? shortcuts</span>
            <span>cf · upsolve · hk · ics</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
