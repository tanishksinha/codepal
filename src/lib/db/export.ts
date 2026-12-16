import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EXPORT_REDACTION_NOTES,
  redactIcsTokenForExport,
  redactNotificationChannelForExport,
  type UserDataExport,
} from "@/lib/account/export-schema";
import { PUBLIC_CHANNEL_COLUMNS } from "@/lib/db/reminders";
import type { Database } from "@/lib/db/types";

const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

async function fetchPagedCfSubmissions(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<Database["public"]["Tables"]["cf_submissions"]["Row"][]> {
  const all: Database["public"]["Tables"]["cf_submissions"]["Row"][] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const { data, error } = await supabase
      .from("cf_submissions")
      .select("*")
      .eq("user_id", userId)
      .order("submission_id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error || data.length === 0) break;
    all.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return all;
}

async function fetchPagedActivityEvents(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<Database["public"]["Tables"]["activity_events"]["Row"][]> {
  const all: Database["public"]["Tables"]["activity_events"]["Row"][] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const { data, error } = await supabase
      .from("activity_events")
      .select("*")
      .eq("user_id", userId)
      .order("day", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error || data.length === 0) break;
    all.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return all;
}

async function fetchRedactedIcsTokens(supabase: SupabaseClient<Database>, userId: string) {
  const { data } = await supabase
    .from("ics_tokens")
    .select("rotated_at, created_at, updated_at")
    .eq("user_id", userId);
  return (data ?? []).map(redactIcsTokenForExport);
}

async function fetchRedactedChannels(supabase: SupabaseClient<Database>, userId: string) {
  const { data } = await supabase
    .from("notification_channels")
    .select(PUBLIC_CHANNEL_COLUMNS)
    .eq("user_id", userId);
  return (data ?? []).map(redactNotificationChannelForExport);
}

/**
 * Exports all per-user data via the authenticated RLS-enforced client.
 * Channel secrets (`notification_channels.config`) and calendar feed credentials
 * (`ics_tokens.token`) are never selected or serialized.
 */
export async function buildUserDataExport(
  supabase: SupabaseClient<Database>,
  user: { id: string; email?: string | null },
  now: Date = new Date(),
): Promise<UserDataExport> {
  const userId = user.id;

  const [
    profilesRes,
    syncStateRes,
    cfSubmissions,
    upsolveRes,
    icsTokens,
    dailyTrioRes,
    csesProgressRes,
    channels,
    prefsRes,
    outboxRes,
    contestRemindersRes,
    cardsRes,
    templatesRes,
    activityEvents,
    protectionsRes,
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId),
    supabase.from("sync_state").select("*").eq("user_id", userId),
    fetchPagedCfSubmissions(supabase, userId),
    supabase.from("upsolve_items").select("*").eq("user_id", userId),
    fetchRedactedIcsTokens(supabase, userId),
    supabase.from("daily_trio").select("*").eq("user_id", userId),
    supabase.from("cses_progress").select("*").eq("user_id", userId),
    fetchRedactedChannels(supabase, userId),
    supabase.from("notification_prefs").select("*").eq("user_id", userId),
    supabase
      .from("notification_outbox")
      .select("*")
      .eq("user_id", userId)
      .order("send_at", { ascending: false })
      .limit(2000),
    supabase.from("contest_reminders").select("*").eq("user_id", userId),
    supabase.from("hackathon_cards").select("*").eq("user_id", userId),
    supabase.from("templates").select("*").eq("user_id", userId),
    fetchPagedActivityEvents(supabase, userId),
    supabase.from("streak_protections").select("*").eq("user_id", userId),
  ]);

  const cardIds = (cardsRes.data ?? []).map((c) => c.id);
  const [deadlinesRes, checklistRes, cardTemplatesRes] =
    cardIds.length > 0
      ? await Promise.all([
          supabase.from("card_deadlines").select("*").in("card_id", cardIds),
          supabase.from("card_checklist").select("*").in("card_id", cardIds),
          supabase.from("card_templates").select("*").in("card_id", cardIds),
        ])
      : [{ data: [] }, { data: [] }, { data: [] }];

  return {
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    user: {
      id: userId,
      email: user.email ?? null,
    },
    redactions: EXPORT_REDACTION_NOTES,
    data: {
      profiles: profilesRes.data ?? [],
      sync_state: syncStateRes.data ?? [],
      cf_submissions: cfSubmissions,
      upsolve_items: upsolveRes.data ?? [],
      ics_tokens: icsTokens,
      daily_trio: dailyTrioRes.data ?? [],
      cses_progress: csesProgressRes.data ?? [],
      notification_channels: channels,
      notification_prefs: prefsRes.data ?? [],
      notification_outbox: outboxRes.data ?? [],
      contest_reminders: contestRemindersRes.data ?? [],
      hackathon_cards: cardsRes.data ?? [],
      card_deadlines: deadlinesRes.data ?? [],
      card_checklist: checklistRes.data ?? [],
      templates: templatesRes.data ?? [],
      card_templates: cardTemplatesRes.data ?? [],
      activity_events: activityEvents,
      streak_protections: protectionsRes.data ?? [],
    },
  };
}
