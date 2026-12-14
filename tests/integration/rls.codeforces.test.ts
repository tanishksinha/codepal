import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

describe("Phase 1 Codeforces core Row Level Security & column grants", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userAId = "";
  let userBId = "";
  let upsolveAId = "";
  let upsolveBId = "";
  const password = "Test-Password-Phase1-99!";
  const suffix = String(Date.now());
  const emailA = `cf-user-a-${suffix}@cockpit.local`;
  const emailB = `cf-user-b-${suffix}@cockpit.local`;

  beforeAll(async () => {
    if (!PUBLISHABLE_KEY || !SECRET_KEY) {
      throw new Error(
        "Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY or SUPABASE_SECRET_KEY for integration test",
      );
    }

    const resA = await admin.auth.admin.createUser({
      email: emailA,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Alice CF" },
    });
    if (resA.error) throw new Error(resA.error.message);
    userAId = resA.data.user.id;

    const resB = await admin.auth.admin.createUser({
      email: emailB,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Bob CF" },
    });
    if (resB.error) throw new Error(resB.error.message);
    userBId = resB.data.user.id;

    // Seed shared cache tables via service role
    await admin.from("cf_contests").upsert({
      id: 99001,
      name: "RLS Test Round",
      type: "CF",
      phase: "FINISHED",
      start_time: "2026-12-10T14:35:00.000Z",
      duration_seconds: 7200,
    });
    await admin.from("cf_problems").upsert({
      contest_id: 99001,
      index: "C",
      name: "RLS Test Problem",
      rating: 1600,
      tags: ["dp"],
    });

    // Seed per-user rows for both users
    await admin.from("cf_submissions").upsert([
      {
        user_id: userAId,
        submission_id: 900001,
        contest_id: 99001,
        problem_index: "A",
        problem_name: "A",
        verdict: "OK",
        participant_type: "CONTESTANT",
        is_team: false,
        submitted_at: "2026-12-10T14:40:00.000Z",
      },
      {
        user_id: userBId,
        submission_id: 900002,
        contest_id: 99001,
        problem_index: "A",
        problem_name: "A",
        verdict: "OK",
        participant_type: "CONTESTANT",
        is_team: false,
        submitted_at: "2026-12-10T14:41:00.000Z",
      },
    ]);

    await admin.from("sync_state").upsert([
      { user_id: userAId, source: "codeforces", status: "idle" },
      { user_id: userBId, source: "codeforces", status: "idle" },
    ]);

    const upA = await admin
      .from("upsolve_items")
      .insert({
        user_id: userAId,
        contest_id: 99001,
        problem_index: "C",
        status: "pending",
        priority: 0.9,
      })
      .select("id")
      .single();
    if (upA.error) throw new Error(upA.error.message);
    upsolveAId = upA.data.id;

    const upB = await admin
      .from("upsolve_items")
      .insert({
        user_id: userBId,
        contest_id: 99001,
        problem_index: "C",
        status: "pending",
        priority: 0.8,
      })
      .select("id")
      .single();
    if (upB.error) throw new Error(upB.error.message);
    upsolveBId = upB.data.id;

    await admin.from("ics_tokens").upsert([
      { user_id: userAId, token: `tokenA_${suffix}_0000000000000000000000000` },
      { user_id: userBId, token: `tokenB_${suffix}_0000000000000000000000000` },
    ]);
  });

  afterAll(async () => {
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
    await admin.from("cf_problems").delete().eq("contest_id", 99001);
    await admin.from("cf_contests").delete().eq("id", 99001);
  });

  it("isolates per-user tables, protects shared cache writes, and blocks client UPDATE on profiles.cf_handle", async () => {
    const clientA = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await clientA.auth.signInWithPassword({ email: emailA, password });
    expect(signIn.error).toBeNull();

    // 1. User A reads shared cache tables, cannot write them
    const contestsRead = await clientA.from("cf_contests").select("id").eq("id", 99001);
    expect(contestsRead.error).toBeNull();
    expect(contestsRead.data).toHaveLength(1);

    const contestsWrite = await clientA.from("cf_contests").insert({
      id: 99002,
      name: "Rogue",
      type: "CF",
      phase: "BEFORE",
      duration_seconds: 3600,
    });
    expect(contestsWrite.error).not.toBeNull();

    const problemsWrite = await clientA.from("cf_problems").insert({
      contest_id: 99001,
      index: "Z",
      name: "Rogue",
      tags: [],
    });
    expect(problemsWrite.error).not.toBeNull();

    // 2. Per-user isolation: User A only sees own rows across all 4 tables
    const subs = await clientA.from("cf_submissions").select("user_id, submission_id");
    expect(subs.error).toBeNull();
    expect(subs.data?.every((r) => r.user_id === userAId)).toBe(true);
    expect(subs.data).toHaveLength(1);

    const syncs = await clientA.from("sync_state").select("user_id");
    expect(syncs.error).toBeNull();
    expect(syncs.data).toEqual([{ user_id: userAId }]);

    const upsolves = await clientA.from("upsolve_items").select("id, user_id");
    expect(upsolves.error).toBeNull();
    expect(upsolves.data).toEqual([{ id: upsolveAId, user_id: userAId }]);

    const tokens = await clientA.from("ics_tokens").select("user_id, token");
    expect(tokens.error).toBeNull();
    expect(tokens.data).toHaveLength(1);
    expect(tokens.data?.[0]?.user_id).toBe(userAId);

    // 3. User A cannot mutate User B's upsolve item, but CAN update own notes/status
    const hijackUpsolve = await clientA
      .from("upsolve_items")
      .update({ status: "dismissed" })
      .eq("id", upsolveBId)
      .select("id");
    expect(hijackUpsolve.error).toBeNull();
    expect(hijackUpsolve.data).toEqual([]);

    const ownNote = await clientA
      .from("upsolve_items")
      .update({ notes: "Use segment tree" })
      .eq("id", upsolveAId)
      .select("notes")
      .single();
    expect(ownNote.error).toBeNull();
    expect(ownNote.data?.notes).toBe("Use segment tree");

    // 4. User A cannot update profiles.cf_handle directly (column grant omitted per D-011)
    const cfHandleDirect = await clientA
      .from("profiles")
      .update({ cf_handle: "tourist" })
      .eq("id", userAId);
    expect(cfHandleDirect.error).not.toBeNull();

    // 5. User A CAN update profiles.github_username and onboarding_done
    const allowedProfile = await clientA
      .from("profiles")
      .update({ github_username: "alice-dev", onboarding_done: true })
      .eq("id", userAId)
      .select("github_username, onboarding_done")
      .single();
    expect(allowedProfile.error).toBeNull();
    expect(allowedProfile.data).toEqual({
      github_username: "alice-dev",
      onboarding_done: true,
    });
  });
});
