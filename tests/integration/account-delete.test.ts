import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXPORTED_USER_TABLES } from "@/lib/account/export-schema";
import { buildUserDataExport } from "@/lib/db/export";
import type { Database } from "@/lib/db/types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

describe("Phase 5b data export and account deletion cascade", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userId = "";
  let cardId = "";
  const suffix = String(Date.now());
  const email = `delete-cascade-${suffix}@cockpit.local`;
  const password = "Test-Password-Delete-99!";

  beforeAll(async () => {
    if (!PUBLISHABLE_KEY || !SECRET_KEY) {
      throw new Error(
        "Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY or SUPABASE_SECRET_KEY for integration test",
      );
    }

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (created.error) throw new Error(created.error.message);
    userId = created.data.user.id;

    // Seed rows across user tables so both export and cascade deletion are thoroughly verified.
    const icsToken = `secret-ics-token-0000000000000000-${suffix}`;
    const seedErrors: (string | undefined)[] = [];
    const track = (res: { error: { message: string } | null }) => {
      if (res.error) seedErrors.push(res.error.message);
    };

    track(await admin.from("ics_tokens").upsert({ user_id: userId, token: icsToken }));
    track(
      await admin
        .from("sync_state")
        .insert({ user_id: userId, source: "codeforces", status: "idle" }),
    );
    track(
      await admin.from("cf_submissions").insert({
        user_id: userId,
        submission_id: 123456,
        contest_id: 2000,
        problem_index: "A",
        problem_name: "Sample",
        verdict: "OK",
        participant_type: "CONTESTANT",
        submitted_at: "2026-12-01T10:00:00Z",
      }),
    );
    track(
      await admin.from("upsolve_items").insert({
        user_id: userId,
        contest_id: 2000,
        problem_index: "B",
        status: "pending",
        priority: 1,
      }),
    );
    track(
      await admin.from("daily_trio").insert({
        user_id: userId,
        day: "2026-12-16",
        slot: "cses",
        problem_ref: {
          kind: "cses",
          taskId: 1068,
          title: "Weird Algorithm",
          category: "Introductory",
        },
      }),
    );
    track(await admin.from("cses_progress").insert({ user_id: userId, task_id: 1068 }));

    const chRes = await admin
      .from("notification_channels")
      .insert({
        user_id: userId,
        type: "discord",
        config: { v: 1, kid: "k1", iv: "iv", ct: "super-secret-ct", tag: "tag" },
        hint: "discord …/9999",
        verified_at: "2026-12-01T00:00:00Z",
        enabled: true,
      })
      .select("id")
      .single();
    if (chRes.error) throw new Error(chRes.error.message);

    track(
      await admin
        .from("notification_prefs")
        .upsert({ user_id: userId, streak_nudge_time: "20:00" }),
    );
    track(
      await admin.from("notification_outbox").insert({
        user_id: userId,
        channel_id: chRes.data.id,
        dedupe_key: `test:${suffix}:${userId}`,
        kind: "test",
        payload: { title: "hi", body: "hi", url: "http://localhost:3000" },
        send_at: "2026-12-16T00:00:00Z",
      }),
    );
    track(
      await admin
        .from("contest_reminders")
        .insert({ user_id: userId, contest_id: 2000, enabled: false }),
    );

    const cardRes = await admin
      .from("hackathon_cards")
      .insert({
        user_id: userId,
        source: "manual",
        title: "Delete Test Hack",
        status: "saved",
        position: "a0",
        mode: "online",
      })
      .select("id")
      .single();
    if (cardRes.error) throw new Error(cardRes.error.message);
    cardId = cardRes.data.id;

    track(
      await admin.from("card_deadlines").insert({
        card_id: cardId,
        kind: "final",
        label: "Final",
        due_at: "2026-12-20T12:00:00Z",
      }),
    );
    track(
      await admin.from("card_checklist").insert({
        card_id: cardId,
        text: "Repo created",
        position: 0,
      }),
    );
    const tplRes = await admin
      .from("templates")
      .insert({
        user_id: userId,
        name: "Starter",
        repo_url: "https://github.com/octocat/hello-world",
      })
      .select("id")
      .single();
    if (tplRes.error) throw new Error(tplRes.error.message);
    track(
      await admin.from("card_templates").insert({ card_id: cardId, template_id: tplRes.data.id }),
    );

    track(
      await admin.from("activity_events").insert({
        user_id: userId,
        source: "manual",
        day: "2026-12-16",
        points: 2,
        kind: "study",
        ref: `manual:${suffix}`,
      }),
    );
    track(
      await admin.from("streak_protections").insert({
        user_id: userId,
        kind: "exam",
        start_day: "2026-12-10",
        end_day: "2026-12-12",
      }),
    );

    if (seedErrors.length > 0) {
      throw new Error(`Seed errors: ${seedErrors.join("; ")}`);
    }
  });

  afterAll(async () => {
    if (userId) {
      await admin.auth.admin.deleteUser(userId);
    }
  });

  it("exports all 18 user tables without leaking secrets, then deletes every row on account deletion", async () => {
    const userClient = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await userClient.auth.signInWithPassword({ email, password });
    expect(signIn.error).toBeNull();

    const exported = await buildUserDataExport(userClient, { id: userId, email });
    expect(exported.schemaVersion).toBe(1);
    expect(exported.user.id).toBe(userId);
    for (const table of EXPORTED_USER_TABLES) {
      expect(exported.data[table].length, `expected non-empty export for ${table}`).toBeGreaterThan(
        0,
      );
    }

    const serialized = JSON.stringify(exported);
    expect(serialized).not.toContain(`secret-ics-token-0000000000000000-${suffix}`);
    expect(serialized).not.toContain("super-secret-ct");
    expect(serialized).toContain("discord …/9999");

    // Delete account via auth.admin.deleteUser (same mechanism as deleteUserAccount)
    const delRes = await admin.auth.admin.deleteUser(userId);
    expect(delRes.error).toBeNull();

    // Confirm zero rows remain across every single user table!
    const checks = await Promise.all([
      admin.from("profiles").select("id").eq("id", userId),
      admin.from("sync_state").select("source").eq("user_id", userId),
      admin.from("cf_submissions").select("submission_id").eq("user_id", userId),
      admin.from("upsolve_items").select("id").eq("user_id", userId),
      admin.from("ics_tokens").select("user_id").eq("user_id", userId),
      admin.from("daily_trio").select("slot").eq("user_id", userId),
      admin.from("cses_progress").select("task_id").eq("user_id", userId),
      admin.from("notification_channels").select("id").eq("user_id", userId),
      admin.from("notification_prefs").select("user_id").eq("user_id", userId),
      admin.from("notification_outbox").select("id").eq("user_id", userId),
      admin.from("contest_reminders").select("contest_id").eq("user_id", userId),
      admin.from("hackathon_cards").select("id").eq("user_id", userId),
      admin.from("card_deadlines").select("id").eq("card_id", cardId),
      admin.from("card_checklist").select("id").eq("card_id", cardId),
      admin.from("templates").select("id").eq("user_id", userId),
      admin.from("card_templates").select("card_id").eq("card_id", cardId),
      admin.from("activity_events").select("id").eq("user_id", userId),
      admin.from("streak_protections").select("id").eq("user_id", userId),
    ]);

    for (const res of checks) {
      expect(res.error).toBeNull();
      expect(res.data).toEqual([]);
    }

    userId = "";
  });
});
