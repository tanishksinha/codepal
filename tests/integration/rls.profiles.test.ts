import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

describe("profiles Row Level Security isolation", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userAId = "";
  let userBId = "";
  const password = "Test-Password-Phase0-99!";
  const emailA = `user-a-${String(Date.now())}@cockpit.local`;
  const emailB = `user-b-${String(Date.now())}@cockpit.local`;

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
      user_metadata: { full_name: "Alice Competitive" },
    });
    if (resA.error) {
      throw new Error(`Failed to create user A: ${resA.error.message}`);
    }
    userAId = resA.data.user.id;

    const resB = await admin.auth.admin.createUser({
      email: emailB,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Bob Builder" },
    });
    if (resB.error) {
      throw new Error(`Failed to create user B: ${resB.error.message}`);
    }
    userBId = resB.data.user.id;
  });

  afterAll(async () => {
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  });

  it("provisions profiles automatically and isolates user A from reading or mutating user B", async () => {
    const clientA = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const signInRes = await clientA.auth.signInWithPassword({
      email: emailA,
      password,
    });
    expect(signInRes.error).toBeNull();

    // 1. User A reads own profile
    const ownProfile = await clientA
      .from("profiles")
      .select("id, display_name, timezone")
      .eq("id", userAId)
      .maybeSingle();

    expect(ownProfile.error).toBeNull();
    expect(ownProfile.data).toEqual({
      id: userAId,
      display_name: "Alice Competitive",
      timezone: "Asia/Kolkata",
    });

    // 2. User A cannot read User B's profile by ID
    const otherProfile = await clientA
      .from("profiles")
      .select("id, display_name, timezone")
      .eq("id", userBId)
      .maybeSingle();

    expect(otherProfile.error).toBeNull();
    expect(otherProfile.data).toBeNull();

    // 3. Unfiltered select returns only User A's row
    const allVisible = await clientA.from("profiles").select("id");
    expect(allVisible.error).toBeNull();
    expect(allVisible.data).toEqual([{ id: userAId }]);

    // 4. User A cannot update User B's profile
    const updateAttempt = await clientA
      .from("profiles")
      .update({ display_name: "Hijacked" })
      .eq("id", userBId)
      .select("id");

    expect(updateAttempt.error).toBeNull();
    expect(updateAttempt.data).toEqual([]);

    const verifyB = await admin.from("profiles").select("display_name").eq("id", userBId).single();
    expect(verifyB.data?.display_name).toBe("Bob Builder");

    // 5. Anonymous client cannot read any profiles
    const anonClient = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const anonSelect = await anonClient.from("profiles").select("id");
    expect(anonSelect.error).not.toBeNull();
  });
});
