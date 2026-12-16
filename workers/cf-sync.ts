import "server-only";
import { syncSharedOpportunities } from "@/lib/db/hackathons";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { syncGithubActivityForUser } from "@/lib/sync/github";
import { runCodeforcesSyncSlice, syncSharedContests, syncSharedProblems } from "@/lib/sync/runner";

export interface CfSyncCronReport {
  contestsSynced: number;
  problemsSynced: number;
  opportunitiesSynced: number;
  usersProcessed: number;
  githubUsersSynced: number;
  errors: number;
}

const ACTIVE_WINDOW_DAYS = 14;
const MAX_USERS_PER_RUN = 15;

/**
 * Scheduled backstop worker (SPEC section 6).
 * Refreshes shared caches and advances/refreshes Codeforces sync for users active in the last 14 days.
 */
export async function runCfSyncCron(): Promise<CfSyncCronReport> {
  const contestsSynced = await syncSharedContests(false);
  const problemsSynced = await syncSharedProblems(false);

  // Best-effort shared opportunities refresh (6h TTL); never allowed to fail cf-sync.
  let opportunitiesSynced = 0;
  try {
    const oppRes = await syncSharedOpportunities(false);
    opportunitiesSynced = oppRes.totalUpserted;
  } catch {
    opportunitiesSynced = 0;
  }

  const admin = createSupabaseAdminClient();
  const activeCutoff = new Date(Date.now() - ACTIVE_WINDOW_DAYS * 86_400_000).toISOString();

  const { data: activeUsers } = await admin
    .from("profiles")
    .select("id, cf_handle, github_username")
    .eq("onboarding_done", true)
    .gte("last_active_at", activeCutoff)
    .order("last_active_at", { ascending: false })
    .limit(MAX_USERS_PER_RUN);

  let usersProcessed = 0;
  let githubUsersSynced = 0;
  let errors = 0;

  for (const user of activeUsers ?? []) {
    if (user.cf_handle) {
      const res = await runCodeforcesSyncSlice(user.id, { budgetMs: 15_000 });
      usersProcessed += 1;
      if (res.outcome === "error") {
        errors += 1;
      }
    }
    if (user.github_username) {
      try {
        const ghRes = await syncGithubActivityForUser(user.id, { force: false });
        if (ghRes.outcome === "synced") {
          githubUsersSynced += 1;
        }
      } catch {
        // Best-effort: GitHub errors never fail cf-sync.
      }
    }
  }

  return {
    contestsSynced,
    problemsSynced,
    opportunitiesSynced,
    usersProcessed,
    githubUsersSynced,
    errors,
  };
}
