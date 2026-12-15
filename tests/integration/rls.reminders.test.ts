import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? "";
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

describe("Phase 3 Reminders Row Level Security, secret column isolation & SKIP LOCKED", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userAId = "";
  let userBId = "";
  let channelAId = "";
  let channelBId = "";
  const password = "Test-Password-Phase3-99!";
  const suffix = String(Date.now());
  const emailA = `reminders-user-a-${suffix}@cockpit.local`;
  const emailB = `reminders-user-b-${suffix}@cockpit.local`;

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
      user_metadata: { full_name: "Alice Reminders" },
    });
    if (resA.error) throw new Error(resA.error.message);
    userAId = resA.data.user.id;

    const resB = await admin.auth.admin.createUser({
      email: emailB,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Bob Reminders" },
    });
    if (resB.error) throw new Error(resB.error.message);
    userBId = resB.data.user.id;

    const chA = await admin
      .from("notification_channels")
      .insert({
        user_id: userAId,
        type: "discord",
        config: { v: 1, kid: "k1", iv: "ivA", ct: "ctA", tag: "tagA" },
        hint: "discord …/AAAA",
        verified_at: new Date().toISOString(),
        enabled: true,
      })
      .select("id")
      .single();
    if (chA.error) throw new Error(chA.error.message);
    channelAId = chA.data.id;

    const chB = await admin
      .from("notification_channels")
      .insert({
        user_id: userBId,
        type: "telegram",
        config: { v: 1, kid: "k1", iv: "ivB", ct: "ctB", tag: "tagB" },
        hint: "@bob_secret",
        verified_at: new Date().toISOString(),
        enabled: true,
      })
      .select("id")
      .single();
    if (chB.error) throw new Error(chB.error.message);
    channelBId = chB.data.id;

    await admin.from("notification_prefs").upsert([
      {
        user_id: userAId,
        contest_reminders_enabled: true,
        contest_minutes_before: [1440, 60, 10],
      },
      {
        user_id: userBId,
        contest_reminders_enabled: false,
        contest_minutes_before: [60],
      },
    ]);

    await admin.from("contest_reminders").upsert([
      { user_id: userAId, contest_id: 2300, enabled: false },
      { user_id: userBId, contest_id: 2300, enabled: true },
    ]);

    const pastIso = new Date(Date.now() - 60_000).toISOString();
    await admin.from("notification_outbox").insert([
      {
        user_id: userAId,
        channel_id: channelAId,
        dedupe_key: `rls-test:a:${suffix}`,
        kind: "contest",
        payload: { title: "Contest A", body: "Starts in 1 h", url: "https://codeforces.com" },
        send_at: pastIso,
      },
      {
        user_id: userBId,
        channel_id: channelBId,
        dedupe_key: `rls-test:b:${suffix}`,
        kind: "contest",
        payload: { title: "Contest B", body: "Starts in 1 h", url: "https://codeforces.com" },
        send_at: pastIso,
      },
    ]);
  });

  afterAll(async () => {
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  });

  it("isolates all 4 reminder tables per user, blocks config selection, and rejects client writes and server RPCs", async () => {
    const clientA = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await clientA.auth.signInWithPassword({ email: emailA, password });
    expect(signIn.error).toBeNull();

    // 1. notification_channels: User A sees only own non-secret columns
    const chRead = await clientA
      .from("notification_channels")
      .select("id, user_id, type, hint, enabled, failure_count, disabled_reason");
    expect(chRead.error).toBeNull();
    expect(chRead.data).toHaveLength(1);
    expect(chRead.data?.[0]?.id).toBe(channelAId);
    expect(chRead.data?.[0]?.hint).toBe("discord …/AAAA");

    // 2. Selecting config (or *) as authenticated MUST fail (column-level grant excludes config)
    const chConfigRead = await clientA.from("notification_channels").select("id, config");
    expect(chConfigRead.error).not.toBeNull();

    const chStarRead = await clientA.from("notification_channels").select("*");
    expect(chStarRead.error).not.toBeNull();

    // 3. Direct client writes on notification_channels fail
    const chWrite = await clientA.from("notification_channels").insert({
      user_id: userAId,
      type: "email",
      config: { v: 1 },
      hint: "x",
    });
    expect(chWrite.error).not.toBeNull();

    // 4. notification_prefs: User A sees only own row and cannot write directly
    const prefsRead = await clientA
      .from("notification_prefs")
      .select("user_id, contest_reminders_enabled, contest_minutes_before");
    expect(prefsRead.error).toBeNull();
    expect(prefsRead.data).toEqual([
      {
        user_id: userAId,
        contest_reminders_enabled: true,
        contest_minutes_before: [1440, 60, 10],
      },
    ]);

    const prefsWrite = await clientA
      .from("notification_prefs")
      .update({ contest_reminders_enabled: false })
      .eq("user_id", userAId);
    expect(prefsWrite.error).not.toBeNull();

    // 5. notification_outbox: User A sees only own row and cannot mutate
    const outboxRead = await clientA.from("notification_outbox").select("user_id, dedupe_key");
    expect(outboxRead.error).toBeNull();
    expect(outboxRead.data).toEqual([{ user_id: userAId, dedupe_key: `rls-test:a:${suffix}` }]);

    const outboxWrite = await clientA
      .from("notification_outbox")
      .delete()
      .eq("dedupe_key", `rls-test:a:${suffix}`);
    expect(outboxWrite.error).not.toBeNull();

    // 6. contest_reminders: User A sees only own row and cannot mutate directly
    const crRead = await clientA.from("contest_reminders").select("user_id, contest_id, enabled");
    expect(crRead.error).toBeNull();
    expect(crRead.data).toEqual([{ user_id: userAId, contest_id: 2300, enabled: false }]);

    const crWrite = await clientA
      .from("contest_reminders")
      .upsert({ user_id: userBId, contest_id: 2301, enabled: false });
    expect(crWrite.error).not.toBeNull();

    // 7. Server-only RPCs are forbidden to authenticated clients
    const claimAsUser = await clientA.rpc("claim_due_notifications", { p_limit: 5 });
    expect(claimAsUser.error).not.toBeNull();

    const upsertAsUser = await clientA.rpc("upsert_pending_outbox_rows", { p_rows: [] });
    expect(upsertAsUser.error).not.toBeNull();
  });

  it("upsert_pending_outbox_rows is idempotent on dedupe_key and never overwrites sent rows", async () => {
    const dedupeKey = `idem-test:${suffix}`;
    const sendAt1 = new Date(Date.now() + 3600_000).toISOString();
    const sendAt2 = new Date(Date.now() + 7200_000).toISOString();

    const row1 = {
      user_id: userAId,
      channel_id: channelAId,
      dedupe_key: dedupeKey,
      kind: "contest",
      payload: { title: "Round X", body: "Starts in 1 h", url: "https://codeforces.com/1" },
      send_at: sendAt1,
    };

    const first = await admin.rpc("upsert_pending_outbox_rows", { p_rows: [row1] });
    expect(first.error).toBeNull();

    const second = await admin.rpc("upsert_pending_outbox_rows", {
      p_rows: [{ ...row1, send_at: sendAt2 }],
    });
    expect(second.error).toBeNull();

    const rows = await admin
      .from("notification_outbox")
      .select("id, status, send_at")
      .eq("dedupe_key", dedupeKey);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(1);
    expect(new Date(rows.data?.[0]?.send_at ?? 0).getTime()).toBe(new Date(sendAt2).getTime());

    // Mark sent, then run upsert again: sent row must NOT be overwritten
    await admin
      .from("notification_outbox")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("dedupe_key", dedupeKey);

    const third = await admin.rpc("upsert_pending_outbox_rows", {
      p_rows: [{ ...row1, send_at: sendAt1 }],
    });
    expect(third.error).toBeNull();

    const afterSent = await admin
      .from("notification_outbox")
      .select("status, send_at")
      .eq("dedupe_key", dedupeKey)
      .single();
    expect(afterSent.data?.status).toBe("sent");
    expect(new Date(afterSent.data?.send_at ?? 0).getTime()).toBe(new Date(sendAt2).getTime());
  });

  it("claims strictly disjoint rows under concurrent SKIP LOCKED transactions", async () => {
    // Clear existing test outbox rows so this test controls exact due rows
    await admin.from("notification_outbox").delete().in("user_id", [userAId, userBId]);

    const dueIso = new Date(Date.now() - 30_000).toISOString();
    const inserted = await admin
      .from("notification_outbox")
      .insert(
        [1, 2, 3, 4].map((n) => ({
          user_id: userAId,
          channel_id: channelAId,
          dedupe_key: `concurrent:${suffix}:${String(n)}`,
          kind: "contest" as const,
          payload: { title: `Round ${String(n)}`, body: "Starts soon", url: "https://cf.com" },
          send_at: dueIso,
        })),
      )
      .select("id");
    expect(inserted.error).toBeNull();
    expect(inserted.data).toHaveLength(4);

    // Run two concurrent transactions calling claim_due_notifications(2) simultaneously
    const c1 = new pg.Client({ connectionString: DATABASE_URL });
    const c2 = new pg.Client({ connectionString: DATABASE_URL });
    await Promise.all([c1.connect(), c2.connect()]);

    try {
      await c1.query("begin");
      await c2.query("begin");

      // Hold tx1 lock open while tx2 executes SKIP LOCKED
      const res1 = await c1.query<{ id: string }>(
        "select id from public.claim_due_notifications(2, interval '2 minutes')",
      );
      const res2 = await c2.query<{ id: string }>(
        "select id from public.claim_due_notifications(2, interval '2 minutes')",
      );

      await c1.query("commit");
      await c2.query("commit");

      const ids1 = res1.rows.map((r) => r.id);
      const ids2 = res2.rows.map((r) => r.id);

      expect(ids1).toHaveLength(2);
      expect(ids2).toHaveLength(2);
      const overlap = ids1.filter((id) => ids2.includes(id));
      expect(overlap).toEqual([]);
      expect(new Set([...ids1, ...ids2]).size).toBe(4);
    } finally {
      await Promise.all([c1.end(), c2.end()]);
    }
  });
});
