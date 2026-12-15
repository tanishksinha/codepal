import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/env/server";
import type { Database } from "@/lib/db/types";
import {
  deriveSourceLabel,
  type ActiveHackathonColumn,
  type DeadlineKind,
  type HackathonCardDeadline,
  type HackathonMode,
  type HackathonOutcome,
  type HackathonSource,
  type HackathonStatus,
} from "@/lib/hackathons/deadlines";
import type { DiscoverOpportunity, DiscoverSource } from "@/lib/hackathons/discover";
import { comparePositions } from "@/lib/hackathons/fractional-index";
import {
  fetchUpcomingCtftimeEvents,
  type NormalizedOpportunityInput,
} from "@/lib/integrations/ctftime/client";
import { fetchUpcomingDevpostHackathons } from "@/lib/integrations/devpost/client";
import { getRedis } from "@/lib/net/redis";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const OPPORTUNITIES_CACHE_TTL_SEC = 6 * 3600; // 6 hours (SPEC §5)

export interface HackathonChecklistItemView {
  id: string;
  text: string;
  done: boolean;
  position: number;
}

export interface TemplateView {
  id: string;
  name: string;
  repoUrl: string;
  stack: string[];
  notes: string;
}

export interface HackathonCardView {
  id: string;
  opportunityId: string | null;
  source: HackathonSource;
  sourceLabel: string;
  sourceUrl: string | null;
  title: string;
  url: string | null;
  status: HackathonStatus;
  position: string;
  mode: HackathonMode;
  location: string | null;
  prizeText: string | null;
  eligibility: string | null;
  teamNotes: string;
  notes: string;
  outcome: HackathonOutcome | null;
  deadlines: HackathonCardDeadline[];
  checklist: HackathonChecklistItemView[];
  templateIds: string[];
  updatedAt: string;
}

export interface UpcomingDeadlineView {
  id: string;
  cardId: string;
  cardTitle: string;
  cardStatus: ActiveHackathonColumn;
  cardUrl: string | null;
  kind: DeadlineKind;
  label: string;
  dueAt: string;
}

export interface OpportunitySourceStatus {
  source: DiscoverSource;
  label: string;
  status: "ok" | "unavailable";
  fetchedAt: string | null;
  error: string | null;
}

export function isDevpostFeatureEnabled(): boolean {
  return getServerEnv().FEATURE_OPPORTUNITIES_DEVPOST === "true";
}

export async function getUserHackathonBoardData(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{
  activeCards: HackathonCardView[];
  archivedCards: HackathonCardView[];
  templates: TemplateView[];
}> {
  const [cardsRes, templatesRes] = await Promise.all([
    supabase
      .from("hackathon_cards")
      .select(
        "id, opportunity_id, source, source_url, title, url, status, position, mode, location, prize_text, eligibility, team_notes, notes, outcome, updated_at",
      )
      .eq("user_id", userId)
      .order("position", { ascending: true }),
    supabase
      .from("templates")
      .select("id, name, repo_url, stack, notes")
      .eq("user_id", userId)
      .order("created_at", { ascending: true }),
  ]);

  const rawCards = cardsRes.data ?? [];
  const cardIds = rawCards.map((c) => c.id);

  const [deadlinesRes, checklistRes, joinsRes] =
    cardIds.length > 0
      ? await Promise.all([
          supabase
            .from("card_deadlines")
            .select("id, card_id, kind, label, due_at, done")
            .in("card_id", cardIds)
            .order("due_at", { ascending: true }),
          supabase
            .from("card_checklist")
            .select("id, card_id, text, done, position")
            .in("card_id", cardIds)
            .order("position", { ascending: true }),
          supabase.from("card_templates").select("card_id, template_id").in("card_id", cardIds),
        ])
      : [{ data: [] }, { data: [] }, { data: [] }];

  const deadlinesByCard = new Map<string, HackathonCardDeadline[]>();
  for (const row of deadlinesRes.data ?? []) {
    const list = deadlinesByCard.get(row.card_id) ?? [];
    list.push({
      id: row.id,
      kind: row.kind as DeadlineKind,
      label: row.label,
      dueAt: row.due_at,
      done: row.done,
    });
    deadlinesByCard.set(row.card_id, list);
  }

  const checklistByCard = new Map<string, HackathonChecklistItemView[]>();
  for (const row of checklistRes.data ?? []) {
    const list = checklistByCard.get(row.card_id) ?? [];
    list.push({
      id: row.id,
      text: row.text,
      done: row.done,
      position: row.position,
    });
    checklistByCard.set(row.card_id, list);
  }

  const templatesByCard = new Map<string, string[]>();
  for (const row of joinsRes.data ?? []) {
    const list = templatesByCard.get(row.card_id) ?? [];
    list.push(row.template_id);
    templatesByCard.set(row.card_id, list);
  }

  const activeCards: HackathonCardView[] = [];
  const archivedCards: HackathonCardView[] = [];

  for (const row of rawCards) {
    const source = row.source as HackathonSource;
    const card: HackathonCardView = {
      id: row.id,
      opportunityId: row.opportunity_id,
      source,
      sourceLabel: deriveSourceLabel(source, row.url),
      sourceUrl: row.source_url,
      title: row.title,
      url: row.url,
      status: row.status as HackathonStatus,
      position: row.position,
      mode: row.mode as HackathonMode,
      location: row.location,
      prizeText: row.prize_text,
      eligibility: row.eligibility,
      teamNotes: row.team_notes,
      notes: row.notes,
      outcome: (row.outcome as HackathonOutcome | null) ?? null,
      deadlines: deadlinesByCard.get(row.id) ?? [],
      checklist: checklistByCard.get(row.id) ?? [],
      templateIds: templatesByCard.get(row.id) ?? [],
      updatedAt: row.updated_at,
    };

    if (card.status === "archived") {
      archivedCards.push(card);
    } else {
      activeCards.push(card);
    }
  }

  activeCards.sort((a, b) => comparePositions(a.position, b.position));
  archivedCards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const templates: TemplateView[] = (templatesRes.data ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    repoUrl: t.repo_url,
    stack: [...t.stack],
    notes: t.notes,
  }));

  return { activeCards, archivedCards, templates };
}

/**
 * Server-side query for `/today` Up next rail (SPEC §10):
 * returns the nearest `limit` open deadlines on active (non-archived) hackathon cards.
 */
export async function getUpcomingHackathonDeadlines(
  supabase: SupabaseClient<Database>,
  userId: string,
  limit = 3,
  now: Date = new Date(),
): Promise<UpcomingDeadlineView[]> {
  const { data: cards } = await supabase
    .from("hackathon_cards")
    .select("id, title, status, url")
    .eq("user_id", userId)
    .neq("status", "archived");

  if (!cards || cards.length === 0) return [];

  const cardMap = new Map(
    cards.map((c) => [
      c.id,
      {
        title: c.title,
        status: c.status as ActiveHackathonColumn,
        url: c.url,
      },
    ]),
  );

  const { data: deadlines } = await supabase
    .from("card_deadlines")
    .select("id, card_id, kind, label, due_at")
    .in("card_id", [...cardMap.keys()])
    .eq("done", false)
    .order("due_at", { ascending: true })
    .limit(50);

  if (!deadlines || deadlines.length === 0) return [];

  const nowMs = now.getTime();
  const upcoming: UpcomingDeadlineView[] = [];
  const overdue: UpcomingDeadlineView[] = [];

  for (const row of deadlines) {
    const parent = cardMap.get(row.card_id);
    if (!parent) continue;
    const item: UpcomingDeadlineView = {
      id: row.id,
      cardId: row.card_id,
      cardTitle: parent.title,
      cardStatus: parent.status,
      cardUrl: parent.url,
      kind: row.kind as DeadlineKind,
      label: row.label,
      dueAt: row.due_at,
    };
    const dueMs = new Date(row.due_at).getTime();
    if (dueMs >= nowMs) {
      upcoming.push(item);
    } else {
      overdue.push(item);
    }
  }

  overdue.sort((a, b) => new Date(b.dueAt).getTime() - new Date(a.dueAt).getTime());
  return [...upcoming, ...overdue].slice(0, limit);
}

export async function getDiscoverOpportunities(
  supabase: SupabaseClient<Database>,
  now: Date = new Date(),
): Promise<DiscoverOpportunity[]> {
  const allowedSources: DiscoverSource[] = isDevpostFeatureEnabled()
    ? ["ctftime", "devpost"]
    : ["ctftime"];

  const cutoffIso = new Date(now.getTime() - 24 * 3_600_000).toISOString();

  const { data, error } = await supabase
    .from("opportunities")
    .select(
      "id, source, external_id, title, url, source_url, mode, location, prize_text, eligibility, starts_at, ends_at, registration_deadline, fetched_at",
    )
    .in("source", allowedSources)
    .or(`ends_at.is.null,ends_at.gte.${cutoffIso}`)
    .order("starts_at", { ascending: true, nullsFirst: false })
    .limit(120);

  if (error) return [];

  return data.map((row) => ({
    id: row.id,
    source: row.source as DiscoverSource,
    externalId: row.external_id,
    title: row.title,
    url: row.url,
    sourceUrl: row.source_url,
    mode: row.mode as HackathonMode,
    location: row.location,
    prizeText: row.prize_text,
    eligibility: row.eligibility,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    registrationDeadline: row.registration_deadline,
    fetchedAt: row.fetched_at,
  }));
}

async function getRedisFreshness(source: DiscoverSource): Promise<string | null> {
  try {
    const val = await getRedis().get<string>(`opportunities:${source}:fetchedAt`);
    return typeof val === "string" ? val : null;
  } catch {
    return null;
  }
}

async function setRedisFreshness(source: DiscoverSource, iso: string): Promise<void> {
  try {
    await getRedis().set(`opportunities:${source}:fetchedAt`, iso, {
      ex: OPPORTUNITIES_CACHE_TTL_SEC,
    });
  } catch {
    // Non-fatal if Redis is temporarily unavailable
  }
}

async function upsertNormalizedOpportunities(
  items: readonly NormalizedOpportunityInput[],
  fetchedAtIso: string,
): Promise<number> {
  if (items.length === 0) return 0;
  const admin = createSupabaseAdminClient();
  const payload = items.map((item) => ({
    source: item.source,
    external_id: item.externalId,
    title: item.title,
    url: item.url,
    source_url: item.sourceUrl,
    mode: item.mode,
    location: item.location,
    prize_text: item.prizeText,
    eligibility: item.eligibility,
    starts_at: item.startsAt,
    ends_at: item.endsAt,
    registration_deadline: item.registrationDeadline,
    fetched_at: fetchedAtIso,
  }));

  const { error } = await admin
    .from("opportunities")
    .upsert(payload, { onConflict: "source,external_id" });
  if (error) {
    throw new Error(`Failed to cache opportunities: ${error.message}`);
  }
  return payload.length;
}

export async function getInitialOpportunitySourceStatuses(): Promise<OpportunitySourceStatus[]> {
  const statuses: OpportunitySourceStatus[] = [];
  const ctftimeFetched = await getRedisFreshness("ctftime");
  statuses.push({
    source: "ctftime",
    label: "CTFtime",
    status: "ok",
    fetchedAt: ctftimeFetched,
    error: null,
  });

  if (isDevpostFeatureEnabled()) {
    const devpostFetched = await getRedisFreshness("devpost");
    statuses.push({
      source: "devpost",
      label: "Devpost",
      status: "ok",
      fetchedAt: devpostFetched,
      error: null,
    });
  }

  return statuses;
}

/**
 * Refreshes shared opportunities cache (CTFtime 6h TTL + optional feature-flagged Devpost).
 * Source failures are strictly isolated so one unavailable provider never blocks another.
 */
export async function syncSharedOpportunities(
  force = false,
): Promise<{ sources: OpportunitySourceStatus[]; totalUpserted: number }> {
  const sources: OpportunitySourceStatus[] = [];
  let totalUpserted = 0;

  // 1. CTFtime (always enabled, 6-hour cache)
  try {
    const cachedAt = force ? null : await getRedisFreshness("ctftime");
    if (cachedAt) {
      sources.push({
        source: "ctftime",
        label: "CTFtime",
        status: "ok",
        fetchedAt: cachedAt,
        error: null,
      });
    } else {
      const events = await fetchUpcomingCtftimeEvents();
      const nowIso = new Date().toISOString();
      const count = await upsertNormalizedOpportunities(events, nowIso);
      await setRedisFreshness("ctftime", nowIso);
      totalUpserted += count;
      sources.push({
        source: "ctftime",
        label: "CTFtime",
        status: "ok",
        fetchedAt: nowIso,
        error: null,
      });
    }
  } catch (err) {
    sources.push({
      source: "ctftime",
      label: "CTFtime",
      status: "unavailable",
      fetchedAt: await getRedisFreshness("ctftime"),
      error: err instanceof Error ? err.message : "source unavailable",
    });
  }

  // 2. Devpost (optional behind FEATURE_OPPORTUNITIES_DEVPOST=true)
  if (isDevpostFeatureEnabled()) {
    try {
      const cachedAt = force ? null : await getRedisFreshness("devpost");
      if (cachedAt) {
        sources.push({
          source: "devpost",
          label: "Devpost",
          status: "ok",
          fetchedAt: cachedAt,
          error: null,
        });
      } else {
        const items = await fetchUpcomingDevpostHackathons();
        const nowIso = new Date().toISOString();
        const count = await upsertNormalizedOpportunities(items, nowIso);
        await setRedisFreshness("devpost", nowIso);
        totalUpserted += count;
        sources.push({
          source: "devpost",
          label: "Devpost",
          status: "ok",
          fetchedAt: nowIso,
          error: null,
        });
      }
    } catch (err) {
      sources.push({
        source: "devpost",
        label: "Devpost",
        status: "unavailable",
        fetchedAt: await getRedisFreshness("devpost"),
        error: err instanceof Error ? err.message : "source unavailable",
      });
    }
  }

  return { sources, totalUpserted };
}
