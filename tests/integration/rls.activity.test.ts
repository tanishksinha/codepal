import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? "";
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

describe("Phase 5 activity Row Level Security", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userAId = "";
  let userBId = "";
  let clientA: SupabaseClient<Database>;
  let clientB: SupabaseClient<Database>;

  const password = "Test-Password-Phase5-99!";
  const suffix = String(Date.now());
  const emailA = `activity-user-a-${suffix}@cockpit.local`;
  const emailB = `activity-user-b-${suffix}@cockpit.local`;

  async function signedInClient(email: string): Promise<SupabaseClient<Database>> {
    const client = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
    return client;
  }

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
    });
    if (resA.error) throw new Error(resA.error.message);
    userAId = resA.data.user.id;

    const resB = await admin.auth.admin.createUser({
      email: emailB,
      password,
      email_confirm: true,
    });
    if (resB.error) throw new Error(resB.error.message);
    userBId = resB.data.user.id;

    const seed = await admin.from("activity_events").insert([
      {
        user_id: userAId,
        source: "codeforces",
        day: "2026-12-01",
        points: 3,
        kind: "solve",
        ref: "cf:solve:2000A",
      },
      {
        user_id: userBId,
        source: "github",
        day: "2026-12-01",
        points: 2,
        kind: "contributions",
        ref: "gh:2026-12-01",
      },
    ]);
    if (seed.error) throw new Error(seed.error.message);

    const prot = await admin.from("streak_protections").insert({
      user_id: userBId,
      kind: "vacation",
      start_day: "2026-11-01",
      end_day: "2026-11-05",
    });
    if (prot.error) throw new Error(prot.error.message);

    clientA = await signedInClient(emailA);
    clientB = await signedInClient(emailB);
  });

  afterAll(async () => {
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  });

  it("user A reads only their own activity events and protections", async () => {
    const events = await clientA.from("activity_events").select("user_id, ref");
    expect(events.error).toBeNull();
    expect(events.data?.map((e) => e.user_id)).toEqual([userAId]);

    const prots = await clientA.from("streak_protections").select("id");
    expect(prots.error).toBeNull();
    expect(prots.data).toEqual([]);

    const bEvents = await clientB.from("activity_events").select("user_id");
    expect(bEvents.data?.map((e) => e.user_id)).toEqual([userBId]);
  });

  it("allows a manual row with 1 to 3 points for oneself", async () => {
    const res = await clientA.from("activity_events").insert({
      user_id: userAId,
      source: "manual",
      day: "2026-12-02",
      points: 3,
      kind: "study",
      ref: `manual:${suffix}:ok`,
    });
    expect(res.error).toBeNull();
  });

  it("rejects manual rows outside 1 to 3 points", async () => {
    const res = await clientA.from("activity_events").insert({
      user_id: userAId,
      source: "manual",
      day: "2026-12-02",
      points: 4,
      kind: "study",
      ref: `manual:${suffix}:too-many`,
    });
    expect(res.error).not.toBeNull();

    // The CHECK applies to the server too, not only to client inserts.
    const adminRes = await admin.from("activity_events").insert({
      user_id: userAId,
      source: "manual",
      day: "2026-12-02",
      points: 5,
      kind: "study",
      ref: `manual:${suffix}:admin-too-many`,
    });
    expect(adminRes.error).not.toBeNull();
  });

  it("rejects forged codeforces/github rows, other users' rows and far-future days", async () => {
    const forged = await clientA.from("activity_events").insert({
      user_id: userAId,
      source: "codeforces",
      day: "2026-12-02",
      points: 4,
      kind: "solve",
      ref: `cf:solve:forged-${suffix}`,
    });
    expect(forged.error).not.toBeNull();

    const otherUser = await clientA.from("activity_events").insert({
      user_id: userBId,
      source: "manual",
      day: "2026-12-02",
      points: 1,
      kind: "study",
      ref: `manual:${suffix}:other`,
    });
    expect(otherUser.error).not.toBeNull();

    const future = await clientA.from("activity_events").insert({
      user_id: userAId,
      source: "manual",
      day: "2099-01-01",
      points: 1,
      kind: "study",
      ref: `manual:${suffix}:future`,
    });
    expect(future.error).not.toBeNull();
  });

  it("lets a user delete only their own manual rows", async () => {
    const delCf = await clientA
      .from("activity_events")
      .delete()
      .eq("ref", "cf:solve:2000A")
      .select("id");
    expect(delCf.data ?? []).toEqual([]);

    const delOther = await clientA
      .from("activity_events")
      .delete()
      .eq("user_id", userBId)
      .select("id");
    expect(delOther.data ?? []).toEqual([]);

    const delOwn = await clientA
      .from("activity_events")
      .delete()
      .eq("ref", `manual:${suffix}:ok`)
      .select("id");
    expect(delOwn.data?.length).toBe(1);
  });

  it("denies client writes to streak_protections", async () => {
    const res = await clientA.from("streak_protections").insert({
      user_id: userAId,
      kind: "exam",
      start_day: "2026-12-01",
      end_day: "2026-12-10",
    });
    expect(res.error).not.toBeNull();
  });

  it("denies apply_streak_freeze to authenticated clients", async () => {
    const res = await clientA.rpc("apply_streak_freeze", {
      p_user_id: userAId,
      p_day: "2026-12-03",
    });
    expect(res.error).not.toBeNull();
  });

  it("applies a freeze once per day and at most twice per calendar month", async () => {
    const first = await admin.rpc("apply_streak_freeze", {
      p_user_id: userAId,
      p_day: "2026-10-03",
    });
    expect(first.error).toBeNull();

    const twice = await admin.rpc("apply_streak_freeze", {
      p_user_id: userAId,
      p_day: "2026-10-03",
    });
    expect(twice.error?.message).toContain("freeze_already_applied");

    const second = await admin.rpc("apply_streak_freeze", {
      p_user_id: userAId,
      p_day: "2026-10-20",
    });
    expect(second.error).toBeNull();

    const third = await admin.rpc("apply_streak_freeze", {
      p_user_id: userAId,
      p_day: "2026-10-28",
    });
    expect(third.error?.message).toContain("freeze_month_cap");

    // A different month has its own allowance.
    const nextMonth = await admin.rpc("apply_streak_freeze", {
      p_user_id: userAId,
      p_day: "2026-11-01",
    });
    expect(nextMonth.error).toBeNull();
  });

  it("holds the monthly cap under concurrent freeze requests", async () => {
    const days = ["2026-09-02", "2026-09-05", "2026-09-09", "2026-09-14", "2026-09-21"];
    const results = await Promise.all(
      days.map((d) => admin.rpc("apply_streak_freeze", { p_user_id: userBId, p_day: d })),
    );
    expect(results.filter((r) => r.error === null).length).toBe(2);

    const stored = await admin
      .from("streak_protections")
      .select("id")
      .eq("user_id", userBId)
      .eq("kind", "freeze")
      .gte("start_day", "2026-09-01")
      .lte("start_day", "2026-09-30");
    expect(stored.data?.length).toBe(2);
  });

  it("allows at most one open-ended exam range per user", async () => {
    const open1 = await admin
      .from("streak_protections")
      .insert({ user_id: userAId, kind: "exam", start_day: "2026-12-01", end_day: null });
    expect(open1.error).toBeNull();

    const open2 = await admin
      .from("streak_protections")
      .insert({ user_id: userAId, kind: "exam", start_day: "2026-12-05", end_day: null });
    expect(open2.error).not.toBeNull();

    const openVacation = await admin
      .from("streak_protections")
      .insert({ user_id: userBId, kind: "vacation", start_day: "2026-12-05", end_day: null });
    expect(openVacation.error).not.toBeNull();
  });

  it("lets a user update only cockpit_density among new profile columns and read own streak_nudge_time", async () => {
    const upd = await clientA
      .from("profiles")
      .update({ cockpit_density: true })
      .eq("id", userAId)
      .select("cockpit_density")
      .single();
    expect(upd.error).toBeNull();
    expect(upd.data?.cockpit_density).toBe(true);

    const prefs = await clientA.from("notification_prefs").select("streak_nudge_time");
    expect(prefs.error).toBeNull();
  });

  it("uses an empty search_path on every SECURITY DEFINER function in public", async () => {
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    try {
      const res = await client.query<{ proname: string; config: string[] | null }>(`
        select p.proname, p.proconfig as config
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosecdef
        order by p.proname;
      `);
      const names = res.rows.map((r) => r.proname);
      expect(names).toEqual(
        expect.arrayContaining([
          "apply_streak_freeze",
          "claim_due_notifications",
          "upsert_pending_outbox_rows",
        ]),
      );
      const unsafe = res.rows.filter(
        (r) => !(r.config ?? []).some((c) => c === 'search_path=""' || c === "search_path="),
      );
      expect(unsafe).toEqual([]);
    } finally {
      await client.end();
    }
  });
});
