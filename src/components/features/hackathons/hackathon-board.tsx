"use client";

import * as React from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CheckSquare, GitBranch, GripVertical, MapPin, Trophy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { HackathonCardView, TemplateView } from "@/lib/db/hackathons";
import {
  ACTIVE_COLUMNS,
  COLUMN_LABELS,
  formatDeadlineLocal,
  pickNearestOpenDeadline,
  sortCardsByNearestDeadline,
  type ActiveHackathonColumn,
} from "@/lib/hackathons/deadlines";
import { comparePositions, generatePositionBetween } from "@/lib/hackathons/fractional-index";
import { cn } from "@/lib/utils";
import { DeadlineCountdownChip } from "./deadline-countdown-chip";

const COL_PREFIX = "col:";

function columnDropId(col: ActiveHackathonColumn): string {
  return `${COL_PREFIX}${col}`;
}

function parseColumnDropId(id: string): ActiveHackathonColumn | null {
  if (!id.startsWith(COL_PREFIX)) return null;
  const col = id.slice(COL_PREFIX.length);
  return (ACTIVE_COLUMNS as readonly string[]).includes(col)
    ? (col as ActiveHackathonColumn)
    : null;
}

interface CardFaceProps {
  card: HackathonCardView;
  templateMap: Map<string, TemplateView>;
  onOpen: (card: HackathonCardView) => void;
  dragHandleProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  isOverlay?: boolean;
}

function CardFace({
  card,
  templateMap,
  onOpen,
  dragHandleProps,
  isOverlay = false,
}: CardFaceProps) {
  const nearestDeadline = pickNearestOpenDeadline(card.deadlines);
  const doneCount = card.checklist.filter((i) => i.done).length;
  const totalCheck = card.checklist.length;
  const firstTemplate =
    card.templateIds.length > 0 ? templateMap.get(card.templateIds[0] ?? "") : undefined;

  return (
    <article
      data-testid={isOverlay ? undefined : `hackathon-card-${card.id}`}
      data-card-status={card.status}
      className={cn(
        "min-w-0 rounded-[var(--radius-card)] border bg-surface-2 p-3 transition-[border-color,transform] duration-[var(--duration-fast)]",
        isOverlay ? "scale-[1.02] border-accent" : "border-border hover:border-border-strong",
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          {...dragHandleProps}
          aria-label={`Move ${card.title}. Press Space to lift, Arrow keys to move, Space to drop.`}
          data-testid={isOverlay ? undefined : `drag-handle-${card.id}`}
          className="rounded mt-0.5 inline-flex min-h-8 min-w-7 shrink-0 cursor-grab items-center justify-center border border-transparent text-muted hover:border-border hover:text-text focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:cursor-grabbing"
        >
          <GripVertical aria-hidden="true" className="size-4" />
        </button>

        <div className="min-w-0 flex-1 space-y-2">
          <button
            type="button"
            onClick={() => {
              onOpen(card);
            }}
            data-testid={isOverlay ? undefined : `open-card-${card.id}`}
            className="block w-full text-left text-sm leading-snug font-semibold text-text hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {card.title}
          </button>

          {/* Source + mode + location */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">{card.sourceLabel}</Badge>
            <Badge tone="muted" className="capitalize">
              {card.mode}
            </Badge>
            {card.location ? (
              <span className="inline-flex items-center gap-1 text-xs text-muted">
                <MapPin aria-hidden="true" className="size-3 shrink-0" />
                <span className="max-w-[140px] truncate">{card.location}</span>
              </span>
            ) : null}
          </div>

          {card.prizeText ? (
            <p className="flex items-center gap-1.5 truncate font-mono text-xs text-muted">
              <Trophy aria-hidden="true" className="size-3 shrink-0 text-warning" />
              <span className="truncate">{card.prizeText}</span>
            </p>
          ) : null}

          {nearestDeadline ? (
            <div className="pt-0.5">
              <DeadlineCountdownChip
                dueAtIso={nearestDeadline.dueAt}
                prefix={nearestDeadline.label}
              />
            </div>
          ) : null}

          {/* Footer: checklist progress + template badge */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1 font-mono tabular">
              <CheckSquare aria-hidden="true" className="size-3.5 text-accent" />
              <span>
                {String(doneCount)}/{String(totalCheck)}
              </span>
            </span>

            {firstTemplate ? (
              <Badge tone="info" className="max-w-[160px] truncate">
                <GitBranch aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate">
                  {firstTemplate.name}
                  {card.templateIds.length > 1 ? ` +${String(card.templateIds.length - 1)}` : ""}
                </span>
              </Badge>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

function SortableCardItem({
  card,
  templateMap,
  onOpen,
}: {
  card: HackathonCardView;
  templateMap: Map<string, TemplateView>;
  onOpen: (card: HackathonCardView) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", status: card.status },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn("min-w-0", isDragging ? "opacity-35" : undefined)}
    >
      <CardFace
        card={card}
        templateMap={templateMap}
        onOpen={onOpen}
        dragHandleProps={{ ...attributes, ...listeners }}
      />
    </div>
  );
}

function BoardColumn({
  column,
  cards,
  templateMap,
  onOpenCard,
}: {
  column: ActiveHackathonColumn;
  cards: HackathonCardView[];
  templateMap: Map<string, TemplateView>;
  onOpenCard: (card: HackathonCardView) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnDropId(column),
    data: { type: "column", status: column },
  });

  return (
    <section
      ref={setNodeRef}
      aria-labelledby={`col-heading-${column}`}
      data-testid={`board-column-${column}`}
      data-column-status={column}
      className={cn(
        "flex min-h-[260px] min-w-0 flex-col rounded-[var(--radius-card)] border p-3 transition-colors duration-[var(--duration-fast)]",
        isOver ? "border-accent bg-accent/5" : "border-border bg-surface",
      )}
    >
      <header className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
        <h2
          id={`col-heading-${column}`}
          className="font-mono text-xs font-semibold tracking-wide text-text uppercase"
        >
          {COLUMN_LABELS[column]}
        </h2>
        <span className="rounded border border-border bg-bg px-1.5 py-0.5 font-mono text-xs text-muted tabular">
          {String(cards.length)}
        </span>
      </header>

      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <div className="flex flex-1 flex-col gap-2.5">
          {cards.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border p-4 text-center font-mono text-xs text-muted">
              $ Drop card here
            </div>
          ) : (
            cards.map((card) => (
              <SortableCardItem
                key={card.id}
                card={card}
                templateMap={templateMap}
                onOpen={onOpenCard}
              />
            ))
          )}
        </div>
      </SortableContext>
    </section>
  );
}

export interface HackathonBoardProps {
  cards: HackathonCardView[];
  templates: TemplateView[];
  viewMode: "board" | "list";
  timezone: string;
  onOpenCard: (card: HackathonCardView) => void;
  onMoveCard: (cardId: string, nextStatus: ActiveHackathonColumn, nextPosition: string) => void;
}

export function HackathonBoard({
  cards,
  templates,
  viewMode,
  timezone,
  onOpenCard,
  onMoveCard,
}: HackathonBoardProps) {
  const [dragPreviewCards, setDragPreviewCards] = React.useState<HackathonCardView[] | null>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const localCards = dragPreviewCards ?? cards;
  const localCardsRef = React.useRef<HackathonCardView[]>(localCards);

  React.useEffect(() => {
    localCardsRef.current = localCards;
  }, [localCards]);

  const updateLocalCards = React.useCallback(
    (updater: (prev: HackathonCardView[]) => HackathonCardView[]) => {
      setDragPreviewCards((prev) => {
        const next = updater(prev ?? localCardsRef.current);
        localCardsRef.current = next;
        return next;
      });
    },
    [],
  );

  const templateMap = React.useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);

  // Custom keyboard coordinate getter so Space -> ArrowRight/ArrowLeft moves reliably across
  // all 4 columns (even when columns are empty or wrapped in 2x2 / 1-col responsive grids).
  const kanbanKeyboardCoordinates = React.useCallback<KeyboardCoordinateGetter>(
    (event, { active, context }) => {
      const { droppableRects, droppableContainers } = context;
      const activeCard = localCardsRef.current.find((c) => c.id === String(active));
      if (!activeCard) return undefined;

      const currentCol: ActiveHackathonColumn =
        activeCard.status === "archived" ? "saved" : activeCard.status;
      const colIdx = ACTIVE_COLUMNS.indexOf(currentCol);

      if (event.code === "ArrowRight" || event.code === "ArrowLeft") {
        const delta = event.code === "ArrowRight" ? 1 : -1;
        const nextCol = ACTIVE_COLUMNS[colIdx + delta];
        if (!nextCol) return undefined;

        const targetDropId = columnDropId(nextCol);
        const targetContainer = droppableContainers.get(targetDropId);
        const rect =
          droppableRects.get(targetDropId) ??
          targetContainer?.rect.current ??
          targetContainer?.node.current?.getBoundingClientRect() ??
          null;
        if (!rect) return undefined;
        event.preventDefault();
        return {
          x: rect.left + 12,
          y: rect.top + 52,
        };
      }

      if (event.code === "ArrowDown" || event.code === "ArrowUp") {
        const colCards = localCardsRef.current
          .filter((c) => c.status === currentCol)
          .sort((a, b) => comparePositions(a.position, b.position));
        const idx = colCards.findIndex((c) => c.id === activeCard.id);
        const delta = event.code === "ArrowDown" ? 1 : -1;
        const neighbor = colCards[idx + delta];
        if (!neighbor) return undefined;

        const neighborContainer = droppableContainers.get(neighbor.id);
        const rect =
          droppableRects.get(neighbor.id) ??
          neighborContainer?.rect.current ??
          neighborContainer?.node.current?.getBoundingClientRect() ??
          null;
        if (!rect) return undefined;
        event.preventDefault();
        return {
          x: rect.left + 20,
          y: rect.top + (delta > 0 ? rect.height - 8 : 8),
        };
      }

      return undefined;
    },
    [],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: kanbanKeyboardCoordinates,
    }),
  );

  const cardsByColumn = React.useMemo(() => {
    const map: Record<ActiveHackathonColumn, HackathonCardView[]> = {
      saved: [],
      registered: [],
      building: [],
      submitted: [],
    };
    for (const card of localCards) {
      if (card.status !== "archived") {
        map[card.status].push(card);
      }
    }
    for (const col of ACTIVE_COLUMNS) {
      map[col].sort((a, b) => comparePositions(a.position, b.position));
    }
    return map;
  }, [localCards]);

  const activeCard = activeId ? (localCards.find((c) => c.id === activeId) ?? null) : null;

  function findContainerForId(id: string): ActiveHackathonColumn | null {
    const col = parseColumnDropId(id);
    if (col) return col;
    const card = localCardsRef.current.find((c) => c.id === id);
    if (!card || card.status === "archived") return null;
    return card.status;
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id));
    setDragPreviewCards(cards);
    localCardsRef.current = cards;
  }

  function handleDragOver(event: DragOverEvent) {
    const { active, over } = event;
    if (!over) return;

    const dragId = String(active.id);
    const overId = String(over.id);
    const fromCol = findContainerForId(dragId);
    const toCol = findContainerForId(overId);
    if (!fromCol || !toCol || fromCol === toCol) return;

    updateLocalCards((prev) => {
      const targetColCards = prev
        .filter((c) => c.status === toCol && c.id !== dragId)
        .sort((a, b) => comparePositions(a.position, b.position));

      const overIdx = targetColCards.findIndex((c) => c.id === overId);
      const beforePos =
        overIdx === -1
          ? (targetColCards[targetColCards.length - 1]?.position ?? null)
          : (targetColCards[overIdx - 1]?.position ?? null);
      const afterPos = overIdx === -1 ? null : (targetColCards[overIdx]?.position ?? null);
      const newPos = generatePositionBetween(beforePos, afterPos);

      return prev.map((c) => (c.id === dragId ? { ...c, status: toCol, position: newPos } : c));
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    const dragId = String(active.id);
    setActiveId(null);

    if (!over) {
      setDragPreviewCards(null);
      localCardsRef.current = cards;
      return;
    }

    const overId = String(over.id);
    const targetCol = findContainerForId(overId);
    if (!targetCol) {
      setDragPreviewCards(null);
      localCardsRef.current = cards;
      return;
    }

    const currentSnapshot = localCardsRef.current;
    const targetCardsWithoutDragged = currentSnapshot
      .filter((c) => c.status === targetCol && c.id !== dragId)
      .sort((a, b) => comparePositions(a.position, b.position));

    let nextPosition: string;
    if (parseColumnDropId(overId) !== null || overId === dragId) {
      const dragged = currentSnapshot.find((c) => c.id === dragId);
      const original = cards.find((c) => c.id === dragId);
      if (dragged && original && dragged.status === targetCol && original.status !== targetCol) {
        nextPosition = dragged.position;
      } else {
        const lastPos =
          targetCardsWithoutDragged[targetCardsWithoutDragged.length - 1]?.position ?? null;
        nextPosition = generatePositionBetween(lastPos, null);
      }
    } else {
      const overIdx = targetCardsWithoutDragged.findIndex((c) => c.id === overId);
      if (overIdx === -1) {
        const lastPos =
          targetCardsWithoutDragged[targetCardsWithoutDragged.length - 1]?.position ?? null;
        nextPosition = generatePositionBetween(lastPos, null);
      } else {
        const origColCards = cards
          .filter((c) => c.status === targetCol)
          .sort((a, b) => comparePositions(a.position, b.position));
        const origIdx = origColCards.findIndex((c) => c.id === dragId);
        const origOverIdx = origColCards.findIndex((c) => c.id === overId);
        const movingDown = origIdx !== -1 && origOverIdx > origIdx;

        const beforePos = movingDown
          ? (targetCardsWithoutDragged[overIdx]?.position ?? null)
          : (targetCardsWithoutDragged[overIdx - 1]?.position ?? null);
        const afterPos = movingDown
          ? (targetCardsWithoutDragged[overIdx + 1]?.position ?? null)
          : (targetCardsWithoutDragged[overIdx]?.position ?? null);
        nextPosition = generatePositionBetween(beforePos, afterPos);
      }
    }

    const original = cards.find((c) => c.id === dragId);
    if (original && original.status === targetCol && original.position === nextPosition) {
      setDragPreviewCards(null);
      return;
    }

    setDragPreviewCards(null);
    localCardsRef.current = currentSnapshot.map((c) =>
      c.id === dragId ? { ...c, status: targetCol, position: nextPosition } : c,
    );
    onMoveCard(dragId, targetCol, nextPosition);
  }

  function handleDragCancel() {
    setActiveId(null);
    setDragPreviewCards(null);
    localCardsRef.current = cards;
  }

  const announcements = React.useMemo<Announcements>(
    () => ({
      onDragStart({ active }) {
        const c = localCardsRef.current.find((item) => item.id === String(active.id));
        return c
          ? `Picked up ${c.title}. Use arrow keys to move across columns, Space to drop.`
          : "";
      },
      onDragOver({ active, over }) {
        if (!over) return "";
        const c = localCardsRef.current.find((item) => item.id === String(active.id));
        const col = findContainerForId(String(over.id));
        if (!c || !col) return "";
        return `${c.title} moved over ${COLUMN_LABELS[col]}.`;
      },
      onDragEnd({ active, over }) {
        const c = localCardsRef.current.find((item) => item.id === String(active.id));
        const col = over ? findContainerForId(String(over.id)) : null;
        if (!c || !col) return "Drag cancelled.";
        return `Dropped ${c.title} in ${COLUMN_LABELS[col]}.`;
      },
      onDragCancel({ active }) {
        const c = localCardsRef.current.find((item) => item.id === String(active.id));
        return c ? `Cancelled moving ${c.title}.` : "Drag cancelled.";
      },
    }),
    [],
  );

  // List View Toggle (SPEC §8.4: same cards sorted by nearest deadline)
  if (viewMode === "list") {
    const sorted = sortCardsByNearestDeadline(localCards);
    if (sorted.length === 0) {
      return (
        <div className="rounded-[var(--radius-card)] border border-border bg-surface p-6 font-mono text-xs text-muted">
          $ No active hackathons yet. Paste a link, add a card, or browse Discover.
        </div>
      );
    }

    return (
      <div
        data-testid="hackathon-list-view"
        className="overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface"
      >
        <table className="w-full min-w-[640px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-2 font-mono text-xs text-muted uppercase">
              <th className="px-3 py-2.5 font-medium">Hackathon</th>
              <th className="px-3 py-2.5 font-medium">Column</th>
              <th className="px-3 py-2.5 font-medium">Nearest deadline</th>
              <th className="px-3 py-2.5 font-medium">Checklist</th>
              <th className="px-3 py-2.5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sorted.map((card) => {
              const nearest = pickNearestOpenDeadline(card.deadlines);
              const done = card.checklist.filter((i) => i.done).length;
              const col: ActiveHackathonColumn = card.status === "archived" ? "saved" : card.status;
              return (
                <tr key={card.id} className="hover:bg-surface-2/60">
                  <td className="px-3 py-3">
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenCard(card);
                        }}
                        className="text-left font-medium text-text hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                      >
                        {card.title}
                      </button>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="neutral">{card.sourceLabel}</Badge>
                        <Badge tone="muted" className="capitalize">
                          {card.mode}
                        </Badge>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <label htmlFor={`list-col-${card.id}`} className="sr-only">
                      Column for {card.title}
                    </label>
                    <select
                      id={`list-col-${card.id}`}
                      value={col}
                      onChange={(e) => {
                        const nextCol = e.target.value as ActiveHackathonColumn;
                        const dest = localCards
                          .filter((c) => c.status === nextCol && c.id !== card.id)
                          .sort((a, b) => comparePositions(a.position, b.position));
                        const nextPos = generatePositionBetween(
                          dest[dest.length - 1]?.position ?? null,
                          null,
                        );
                        onMoveCard(card.id, nextCol, nextPos);
                      }}
                      className="min-h-9 rounded-md border border-border bg-bg px-2 font-mono text-xs text-text"
                    >
                      {ACTIVE_COLUMNS.map((c) => (
                        <option key={c} value={c}>
                          {COLUMN_LABELS[c]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-3">
                    {nearest ? (
                      <div className="space-y-1">
                        <DeadlineCountdownChip dueAtIso={nearest.dueAt} prefix={nearest.label} />
                        <p className="font-mono text-xs text-muted tabular">
                          {formatDeadlineLocal(nearest.dueAt, timezone)}
                        </p>
                      </div>
                    ) : (
                      <span className="font-mono text-xs text-muted">No open deadline</span>
                    )}
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-muted tabular">
                    {String(done)}/{String(card.checklist.length)}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        onOpenCard(card);
                      }}
                    >
                      Open
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            "To lift a hackathon card, press Space. Use Left and Right arrow keys to move between columns, Up and Down to reorder, and Space to drop.",
        },
      }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div
        data-testid="hackathon-kanban-board"
        className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
      >
        {ACTIVE_COLUMNS.map((column) => (
          <BoardColumn
            key={column}
            column={column}
            cards={cardsByColumn[column]}
            templateMap={templateMap}
            onOpenCard={onOpenCard}
          />
        ))}
      </div>

      <DragOverlay
        className="pointer-events-none"
        dropAnimation={{ duration: 120, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }}
      >
        {activeCard ? (
          <CardFace
            card={activeCard}
            templateMap={templateMap}
            onOpen={() => undefined}
            isOverlay
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
