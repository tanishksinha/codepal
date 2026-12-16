import "server-only";
import { deriveGithubEvents } from "@/lib/activity";
import type { Json } from "@/lib/db/types";
import {
  getCachedGithubContributionCalendar,
  GITHUB_CACHE_TTL_SECONDS,
  GithubNotConfiguredError,
  GithubUserNotFoundError,
} from "@/lib/integrations/github";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface SyncGithubResult {
  outcome: "synced" | "skipped_fresh" | "skipped_no_username" | "not_configured" | "error";
  upserted: number;
  errorCode: string | null;
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Syncs the last year of a user's GitHub contribution calendar into activity_events (SPEC §5 & §8.5).
 * Respects the 30-minute staleness window unless `force` is true.
 * Never throws: records per-source error state in sync_state so other sources stay unblocked.
 */
export async function syncGithubActivityForUser(
  userId: string,
  options: { force?: boolean } = {},
): Promise<SyncGithubResult> {
  const admin = createSupabaseAdminClient();
  const force = options.force ?? false;

  const [{ data: profile }, { data: syncRow }] = await Promise.all([
    admin.from("profiles").select("github_username").eq("id", userId).maybeSingle(),
    admin
      .from("sync_state")
      .select("last_synced_at, status")
      .eq("user_id", userId)
      .eq("source", "github")
      .maybeSingle(),
  ]);

  const username = profile?.github_username?.trim() ?? "";
  if (!username) {
    return { outcome: "skipped_no_username", upserted: 0, errorCode: null };
  }

  if (!force && syncRow?.last_synced_at && syncRow.status === "idle") {
    const ageMs = Date.now() - Date.parse(syncRow.last_synced_at);
    if (Number.isFinite(ageMs) && ageMs < GITHUB_CACHE_TTL_SECONDS * 1000) {
      return { outcome: "skipped_fresh", upserted: 0, errorCode: null };
    }
  }

  try {
    const { value: calendar } = await getCachedGithubContributionCalendar(username, { force });
    const derived = deriveGithubEvents(calendar.days);

    for (const batch of chunkArray(derived, 500)) {
      const rows = batch.map((ev) => ({
        user_id: userId,
        source: ev.source,
        day: ev.day,
        points: ev.points,
        kind: ev.kind,
        ref: ev.ref,
        meta: ev.meta as NonNullable<Json>,
      }));
      const { error } = await admin
        .from("activity_events")
        .upsert(rows, { onConflict: "user_id,source,ref" });
      if (error) {
        throw new Error(`Failed to upsert GitHub activity_events: ${error.message}`);
      }
    }

    const doneIso = new Date().toISOString();
    await admin.from("sync_state").upsert(
      {
        user_id: userId,
        source: "github",
        status: "idle",
        cursor: { login: calendar.login, totalContributions: calendar.totalContributions },
        lease_until: null,
        last_synced_at: doneIso,
        last_success_at: doneIso,
        last_error: null,
      },
      { onConflict: "user_id,source" },
    );

    return { outcome: "synced", upserted: derived.length, errorCode: null };
  } catch (error) {
    const errorCode =
      error instanceof GithubNotConfiguredError
        ? "github_not_configured"
        : error instanceof GithubUserNotFoundError
          ? "github_user_not_found"
          : "github_unavailable";

    await admin.from("sync_state").upsert(
      {
        user_id: userId,
        source: "github",
        status: "error",
        lease_until: null,
        last_synced_at: new Date().toISOString(),
        last_error: errorCode,
      },
      { onConflict: "user_id,source" },
    );

    return {
      outcome: error instanceof GithubNotConfiguredError ? "not_configured" : "error",
      upserted: 0,
      errorCode,
    };
  }
}
