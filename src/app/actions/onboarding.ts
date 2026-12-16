"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getOrCreateIcsToken } from "@/lib/db/queries";
import { CfHandleSchema } from "@/lib/integrations/codeforces";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { syncGithubActivityForUser } from "@/lib/sync/github";
import { runCodeforcesSyncSlice } from "@/lib/sync/runner";
import { planHandleChange } from "@/lib/upsolve";

const GithubUsernameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/, "Invalid GitHub username")
  .nullable();

const TimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    },
    { message: "Invalid IANA timezone" },
  );

const SaveOnboardingSchema = z.object({
  cfHandle: CfHandleSchema.nullable(),
  cfRating: z.number().int().nullable().optional(),
  cfMaxRating: z.number().int().nullable().optional(),
  cfRank: z.string().max(64).nullable().optional(),
  cfAvatar: z.string().max(512).nullable().optional(),
  timezone: TimezoneSchema,
  githubUsername: GithubUsernameSchema,
});

export type SaveOnboardingInput = z.infer<typeof SaveOnboardingSchema>;

export interface SaveOnboardingResult {
  ok: true;
  hasHandle: boolean;
}

/**
 * Completes onboarding steps 2 & 3 and kicks off the first resumable sync.
 * All cf_handle writes go through this server action (using the admin client) so handle changes
 * atomically reset cf_submissions, non-solved upsolve_items, and sync_state (DECISIONS.md D-011).
 */
export async function saveOnboardingProfile(
  raw: SaveOnboardingInput,
): Promise<SaveOnboardingResult | { ok: false; error: string }> {
  const parsed = SaveOnboardingSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid onboarding input" };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "Not authenticated" };
  }

  const admin = createSupabaseAdminClient();
  const { data: current } = await admin
    .from("profiles")
    .select("cf_handle, github_username")
    .eq("id", user.id)
    .maybeSingle();

  const changePlan = planHandleChange(current?.cf_handle ?? null, parsed.data.cfHandle);
  if (changePlan.shouldReset) {
    await Promise.all([
      admin.from("cf_submissions").delete().eq("user_id", user.id),
      admin.from("upsolve_items").delete().eq("user_id", user.id).neq("status", "solved"),
      admin.from("sync_state").delete().eq("user_id", user.id).eq("source", "codeforces"),
      admin.from("activity_events").delete().eq("user_id", user.id).eq("source", "codeforces"),
    ]);
  }

  const ghChanged =
    (current?.github_username ?? "").toLowerCase() !==
    (parsed.data.githubUsername ?? "").toLowerCase();
  if (ghChanged) {
    await Promise.all([
      admin.from("activity_events").delete().eq("user_id", user.id).eq("source", "github"),
      admin.from("sync_state").delete().eq("user_id", user.id).eq("source", "github"),
    ]);
  }

  const { error: updateError } = await admin
    .from("profiles")
    .update({
      cf_handle: parsed.data.cfHandle,
      cf_rating: parsed.data.cfHandle ? (parsed.data.cfRating ?? null) : null,
      cf_max_rating: parsed.data.cfHandle ? (parsed.data.cfMaxRating ?? null) : null,
      cf_rank: parsed.data.cfHandle ? (parsed.data.cfRank ?? null) : null,
      cf_avatar: parsed.data.cfHandle ? (parsed.data.cfAvatar ?? null) : null,
      timezone: parsed.data.timezone,
      github_username: parsed.data.githubUsername,
      onboarding_done: true,
      last_active_at: new Date().toISOString(),
    })
    .eq("id", user.id);

  if (updateError) {
    return { ok: false, error: "Failed to save profile settings" };
  }

  await getOrCreateIcsToken(user.id);

  after(async () => {
    await runCodeforcesSyncSlice(user.id, { force: true });
    if (parsed.data.githubUsername) {
      await syncGithubActivityForUser(user.id, { force: true });
    }
  });

  revalidatePath("/today");
  revalidatePath("/contests");
  revalidatePath("/upsolve");
  revalidatePath("/activity");
  revalidatePath("/onboarding");

  return { ok: true, hasHandle: parsed.data.cfHandle !== null };
}
