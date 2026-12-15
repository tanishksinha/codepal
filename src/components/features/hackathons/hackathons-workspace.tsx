"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Compass, FolderGit2, Kanban, Link2, List, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import {
  archiveHackathonCard,
  deleteHackathonCard,
  moveHackathonCard,
  restoreHackathonCard,
} from "@/app/actions/hackathons";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { HackathonCardView, OpportunitySourceStatus, TemplateView } from "@/lib/db/hackathons";
import type { ActiveHackathonColumn, HackathonOutcome } from "@/lib/hackathons/deadlines";
import type { DiscoverOpportunity } from "@/lib/hackathons/discover";
import { HACKATHONS_QUERY_KEY, PALETTE_QUERY_KEY } from "@/lib/query-keys";
import { AddByLinkDialog } from "./add-by-link-dialog";
import { ArchiveDrawer } from "./archive-drawer";
import { CardDrawer } from "./card-drawer";
import { DiscoverTab } from "./discover-tab";
import { HackathonBoard } from "./hackathon-board";
import { TemplateVaultTab } from "./template-vault-tab";

interface BoardQueryData {
  activeCards: HackathonCardView[];
  archivedCards: HackathonCardView[];
  templates: TemplateView[];
}

export interface HackathonsWorkspaceProps {
  initialActiveCards: HackathonCardView[];
  initialArchivedCards: HackathonCardView[];
  initialTemplates: TemplateView[];
  initialOpportunities: DiscoverOpportunity[];
  initialSources: OpportunitySourceStatus[];
  timezone: string;
}

type WorkspaceTab = "board" | "discover" | "vault";

export function HackathonsWorkspace({
  initialActiveCards,
  initialArchivedCards,
  initialTemplates,
  initialOpportunities,
  initialSources,
  timezone,
}: HackathonsWorkspaceProps) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const searchParams = useSearchParams();

  const initialData = React.useMemo<BoardQueryData>(
    () => ({
      activeCards: initialActiveCards,
      archivedCards: initialArchivedCards,
      templates: initialTemplates,
    }),
    [initialActiveCards, initialArchivedCards, initialTemplates],
  );

  const { data: board } = useQuery<BoardQueryData>({
    queryKey: HACKATHONS_QUERY_KEY,
    queryFn: () => Promise.resolve(initialData),
    initialData,
    staleTime: Infinity,
  });

  const initialAddLink = searchParams.get("add") === "link";
  const initialCardParam = searchParams.get("card");

  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>("board");
  const [viewMode, setViewMode] = React.useState<"board" | "list">("board");
  const [addDialogOpen, setAddDialogOpen] = React.useState(initialAddLink);
  const [addDialogMode, setAddDialogMode] = React.useState<"link" | "manual">("link");
  const [addDialogNonce, setAddDialogNonce] = React.useState(0);
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const [selectedCardId, setSelectedCardId] = React.useState<string | null>(initialCardParam);

  // Pending 5-second undo delete timers
  const pendingDeleteTimersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  React.useEffect(() => {
    const timers = pendingDeleteTimersRef.current;
    return () => {
      for (const [cardId, timer] of timers.entries()) {
        clearTimeout(timer);
        void deleteHackathonCard({ id: cardId });
      }
      timers.clear();
    };
  }, []);

  const selectedCard = React.useMemo(
    () => board.activeCards.find((c) => c.id === selectedCardId) ?? null,
    [board.activeCards, selectedCardId],
  );

  const savedOpportunityIds = React.useMemo(
    () =>
      new Set(
        board.activeCards.map((c) => c.opportunityId).filter((id): id is string => Boolean(id)),
      ),
    [board.activeCards],
  );

  const updateBoard = React.useCallback(
    (updater: (prev: BoardQueryData) => BoardQueryData) => {
      queryClient.setQueryData<BoardQueryData>(HACKATHONS_QUERY_KEY, (prev) =>
        updater(prev ?? initialData),
      );
    },
    [queryClient, initialData],
  );

  function handleCardCreated(card: HackathonCardView) {
    updateBoard((prev) => ({
      ...prev,
      activeCards: [...prev.activeCards, card],
    }));
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
  }

  function handleCardPatched(updated: HackathonCardView) {
    updateBoard((prev) => ({
      ...prev,
      activeCards: prev.activeCards.map((c) => (c.id === updated.id ? updated : c)),
    }));
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
  }

  async function handleMoveCard(
    cardId: string,
    nextStatus: ActiveHackathonColumn,
    nextPosition: string,
  ) {
    const snapshot = queryClient.getQueryData<BoardQueryData>(HACKATHONS_QUERY_KEY) ?? board;

    updateBoard((prev) => ({
      ...prev,
      activeCards: prev.activeCards.map((c) =>
        c.id === cardId ? { ...c, status: nextStatus, position: nextPosition } : c,
      ),
    }));

    const res = await moveHackathonCard({ id: cardId, status: nextStatus, position: nextPosition });
    if (!res.ok) {
      queryClient.setQueryData(HACKATHONS_QUERY_KEY, snapshot);
      pushToast({ title: "Could not move card", description: res.error, variant: "danger" });
      return;
    }
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
  }

  async function handleArchiveCard(card: HackathonCardView, outcome: HackathonOutcome) {
    const snapshot = queryClient.getQueryData<BoardQueryData>(HACKATHONS_QUERY_KEY) ?? board;
    setSelectedCardId(null);

    updateBoard((prev) => ({
      ...prev,
      activeCards: prev.activeCards.filter((c) => c.id !== card.id),
      archivedCards: [{ ...card, status: "archived", outcome }, ...prev.archivedCards],
    }));

    const res = await archiveHackathonCard({ id: card.id, outcome });
    if (!res.ok) {
      queryClient.setQueryData(HACKATHONS_QUERY_KEY, snapshot);
      pushToast({ title: "Could not archive card", description: res.error, variant: "danger" });
      return;
    }

    pushToast({ title: `Archived "${card.title}"` });
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
  }

  async function handleRestoreCard(card: HackathonCardView) {
    const snapshot = queryClient.getQueryData<BoardQueryData>(HACKATHONS_QUERY_KEY) ?? board;

    const res = await restoreHackathonCard({ id: card.id });
    if (!res.ok) {
      queryClient.setQueryData(HACKATHONS_QUERY_KEY, snapshot);
      pushToast({ title: "Could not restore card", description: res.error, variant: "danger" });
      return;
    }

    updateBoard((prev) => ({
      ...prev,
      archivedCards: prev.archivedCards.filter((c) => c.id !== card.id),
      activeCards: [
        ...prev.activeCards,
        { ...card, status: "saved", outcome: null, position: res.position },
      ],
    }));
    pushToast({ title: `Restored "${card.title}" to Saved` });
    void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
  }

  function handleDeleteCard(card: HackathonCardView) {
    const wasArchived = card.status === "archived";
    if (selectedCardId === card.id) {
      setSelectedCardId(null);
    }

    updateBoard((prev) => ({
      ...prev,
      activeCards: prev.activeCards.filter((c) => c.id !== card.id),
      archivedCards: prev.archivedCards.filter((c) => c.id !== card.id),
    }));

    const timer = setTimeout(() => {
      pendingDeleteTimersRef.current.delete(card.id);
      void deleteHackathonCard({ id: card.id }).then((res) => {
        if (!res.ok) {
          updateBoard((prev) => ({
            ...prev,
            activeCards: wasArchived ? prev.activeCards : [...prev.activeCards, card],
            archivedCards: wasArchived ? [card, ...prev.archivedCards] : prev.archivedCards,
          }));
          pushToast({ title: "Could not delete card", description: res.error, variant: "danger" });
        } else {
          void queryClient.invalidateQueries({ queryKey: PALETTE_QUERY_KEY });
        }
      });
    }, 5000);

    pendingDeleteTimersRef.current.set(card.id, timer);

    pushToast({
      title: `Deleted "${card.title}"`,
      actionLabel: "Undo",
      onAction: () => {
        const pending = pendingDeleteTimersRef.current.get(card.id);
        if (pending) {
          clearTimeout(pending);
          pendingDeleteTimersRef.current.delete(card.id);
          updateBoard((prev) => ({
            ...prev,
            activeCards: wasArchived ? prev.activeCards : [...prev.activeCards, card],
            archivedCards: wasArchived ? [card, ...prev.archivedCards] : prev.archivedCards,
          }));
        }
      },
    });
  }

  function handleTemplateCreated(tpl: TemplateView) {
    updateBoard((prev) => ({
      ...prev,
      templates: [...prev.templates, tpl],
    }));
  }

  function handleTemplateDeleted(templateId: string) {
    updateBoard((prev) => ({
      ...prev,
      templates: prev.templates.filter((t) => t.id !== templateId),
      activeCards: prev.activeCards.map((c) => ({
        ...c,
        templateIds: c.templateIds.filter((id) => id !== templateId),
      })),
    }));
  }

  return (
    <div data-page="hackathons" className="space-y-4">
      {/* Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Primary Tabs: Board / Discover / Vault */}
        <div
          role="tablist"
          aria-label="Hackathon tracker views"
          className="inline-flex flex-wrap items-center gap-1 rounded-md border border-border bg-surface p-1"
        >
          <Button
            type="button"
            size="sm"
            variant={activeTab === "board" ? "secondary" : "ghost"}
            role="tab"
            aria-selected={activeTab === "board"}
            data-testid="tab-board"
            onClick={() => {
              setActiveTab("board");
            }}
          >
            <Kanban aria-hidden="true" className="size-3.5" />
            <span>Board ({String(board.activeCards.length)})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "discover" ? "secondary" : "ghost"}
            role="tab"
            aria-selected={activeTab === "discover"}
            data-testid="tab-discover"
            onClick={() => {
              setActiveTab("discover");
            }}
          >
            <Compass aria-hidden="true" className="size-3.5" />
            <span>Discover</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "vault" ? "secondary" : "ghost"}
            role="tab"
            aria-selected={activeTab === "vault"}
            data-testid="tab-vault"
            onClick={() => {
              setActiveTab("vault");
            }}
          >
            <FolderGit2 aria-hidden="true" className="size-3.5" />
            <span>Vault ({String(board.templates.length)})</span>
          </Button>
        </div>

        {/* Right Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "board" ? (
            <div
              role="group"
              aria-label="Board or list view"
              className="inline-flex items-center rounded-md border border-border bg-surface p-0.5"
            >
              <Button
                type="button"
                size="sm"
                variant={viewMode === "board" ? "secondary" : "ghost"}
                aria-pressed={viewMode === "board"}
                data-testid="view-toggle-board"
                onClick={() => {
                  setViewMode("board");
                }}
              >
                <Kanban aria-hidden="true" className="size-3.5" />
                <span>Board</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant={viewMode === "list" ? "secondary" : "ghost"}
                aria-pressed={viewMode === "list"}
                data-testid="view-toggle-list"
                onClick={() => {
                  setViewMode("list");
                }}
              >
                <List aria-hidden="true" className="size-3.5" />
                <span>List</span>
              </Button>
            </div>
          ) : null}

          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="open-archive-btn"
            onClick={() => {
              setArchiveOpen(true);
            }}
          >
            <Archive aria-hidden="true" className="size-3.5" />
            <span>Archive ({String(board.archivedCards.length)})</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="add-manual-card-btn"
            onClick={() => {
              setAddDialogMode("manual");
              setAddDialogNonce((n) => n + 1);
              setAddDialogOpen(true);
            }}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            <span>New card</span>
          </Button>

          <Button
            type="button"
            size="sm"
            data-testid="add-by-link-btn"
            onClick={() => {
              setAddDialogMode("link");
              setAddDialogNonce((n) => n + 1);
              setAddDialogOpen(true);
            }}
          >
            <Link2 aria-hidden="true" className="size-3.5" />
            <span>Add by link</span>
          </Button>
        </div>
      </div>

      {/* Active Tab Content */}
      {activeTab === "board" ? (
        <HackathonBoard
          cards={board.activeCards}
          templates={board.templates}
          viewMode={viewMode}
          timezone={timezone}
          onOpenCard={(card) => {
            setSelectedCardId(card.id);
          }}
          onMoveCard={(cardId, nextStatus, nextPosition) => {
            void handleMoveCard(cardId, nextStatus, nextPosition);
          }}
        />
      ) : null}

      {activeTab === "discover" ? (
        <DiscoverTab
          initialOpportunities={initialOpportunities}
          initialSources={initialSources}
          savedOpportunityIds={savedOpportunityIds}
          timezone={timezone}
          onCardSaved={(card) => {
            handleCardCreated(card);
          }}
        />
      ) : null}

      {activeTab === "vault" ? (
        <TemplateVaultTab
          templates={board.templates}
          onTemplateCreated={handleTemplateCreated}
          onTemplateDeleted={handleTemplateDeleted}
        />
      ) : null}

      {/* Dialogs & Drawers */}
      <AddByLinkDialog
        key={`${addDialogMode}-${String(addDialogNonce)}`}
        open={addDialogOpen}
        initialMode={addDialogMode}
        onOpenChange={setAddDialogOpen}
        onCreated={handleCardCreated}
      />

      <CardDrawer
        card={selectedCard}
        templates={board.templates}
        timezone={timezone}
        onClose={() => {
          setSelectedCardId(null);
        }}
        onCardPatched={handleCardPatched}
        onArchive={(card, outcome) => {
          void handleArchiveCard(card, outcome);
        }}
        onDelete={handleDeleteCard}
      />

      <ArchiveDrawer
        open={archiveOpen}
        archivedCards={board.archivedCards}
        onOpenChange={setArchiveOpen}
        onRestore={(card) => {
          void handleRestoreCard(card);
        }}
        onDelete={handleDeleteCard}
      />
    </div>
  );
}
