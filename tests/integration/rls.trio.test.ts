import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

describe("Phase 2 Daily Trio & CSES Row Level Security", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userAId = "";
  let userBId = "";
  const password = "Test-Password-Phase2-99!";
  const suffix = String(Date.now());
  const emailA = `trio-user-a-${suffix}@cockpit.local`;
  const emailB = `trio-user-b-${suffix}@cockpit.local`;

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
      user_metadata: { full_name: "Alice Trio" },
    });
    if (resA.error) throw new Error(resA.error.message);
    userAId = resA.data.user.id;

    const resB = await admin.auth.admin.createUser({
      email: emailB,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Bob Trio" },
    });
    if (resB.error) throw new Error(resB.error.message);
    userBId = resB.data.user.id;

    await admin.from("daily_trio").upsert([
      {
        user_id: userAId,
        day: "2026-12-14",
        slot: "cses",
        problem_ref: {
          kind: "cses",
          taskId: 1068,
          title: "Weird Algorithm",
          category: "Introductory Problems",
          sortOrder: 1,
        },
        swapped: false,
      },
      {
        user_id: userBId,
        day: "2026-12-14",
        slot: "cses",
        problem_ref: {
          kind: "cses",
          taskId: 1083,
          title: "Missing Number",
          category: "Introductory Problems",
          sortOrder: 2,
        },
        swapped: true,
      },
    ]);

    await admin.from("cses_progress").upsert([
      { user_id: userAId, task_id: 1068 },
      { user_id: userBId, task_id: 1083 },
    ]);
  });

  afterAll(async () => {
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  });

  it("isolates daily_trio and cses_progress per user, protects cses_problems & daily_trio writes, and allows show_trio_tags update", async () => {
    const clientA = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await clientA.auth.signInWithPassword({ email: emailA, password });
    expect(signIn.error).toBeNull();

    // 1. Shared cses_problems is seeded (60 rows), readable by authenticated, not writable
    const csesRead = await clientA
      .from("cses_problems")
      .select("task_id, title, sort_order")
      .order("sort_order", { ascending: true });
    expect(csesRead.error).toBeNull();
    expect(csesRead.data).toHaveLength(60);
    expect(csesRead.data?.[0]?.task_id).toBe(1068);

    const csesWrite = await clientA.from("cses_problems").insert({
      task_id: 999999,
      title: "Rogue Task",
      category: "Hack",
      sort_order: 999,
    });
    expect(csesWrite.error).not.toBeNull();

    // 2. daily_trio isolation: User A only sees own row, never User B's
    const trioRead = await clientA.from("daily_trio").select("user_id, day, slot, swapped");
    expect(trioRead.error).toBeNull();
    expect(trioRead.data).toEqual([
      { user_id: userAId, day: "2026-12-14", slot: "cses", swapped: false },
    ]);

    // 3. daily_trio rejects direct client UPDATE (swap-once enforced server-side)
    const trioTamper = await clientA
      .from("daily_trio")
      .update({ swapped: false })
      .eq("user_id", userAId)
      .eq("day", "2026-12-14")
      .eq("slot", "cses");
    expect(trioTamper.error).not.toBeNull();

    // 4. cses_progress isolation: User A only sees own row, cannot insert for User B
    const progRead = await clientA.from("cses_progress").select("user_id, task_id");
    expect(progRead.error).toBeNull();
    expect(progRead.data).toEqual([{ user_id: userAId, task_id: 1068 }]);

    const progHijack = await clientA.from("cses_progress").insert({
      user_id: userBId,
      task_id: 1069,
    });
    expect(progHijack.error).not.toBeNull();

    // 5. User A can update own profiles.show_trio_tags
    const tagUpdate = await clientA
      .from("profiles")
      .update({ show_trio_tags: true })
      .eq("id", userAId)
      .select("show_trio_tags")
      .single();
    expect(tagUpdate.error).toBeNull();
    expect(tagUpdate.data?.show_trio_tags).toBe(true);
  });
});
