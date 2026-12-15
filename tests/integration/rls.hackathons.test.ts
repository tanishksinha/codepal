import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

describe("Phase 4 Hackathons Row Level Security", () => {
  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userAId = "";
  let userBId = "";
  let oppId = "";
  let cardAId = "";
  let cardBId = "";
  let deadlineAId = "";
  let checklistAId = "";
  let templateAId = "";
  let templateBId = "";

  const password = "Test-Password-Phase4-99!";
  const suffix = String(Date.now());
  const emailA = `hackathons-user-a-${suffix}@cockpit.local`;
  const emailB = `hackathons-user-b-${suffix}@cockpit.local`;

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
      user_metadata: { full_name: "Alice Hack" },
    });
    if (resA.error) throw new Error(resA.error.message);
    userAId = resA.data.user.id;

    const resB = await admin.auth.admin.createUser({
      email: emailB,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Bob Hack" },
    });
    if (resB.error) throw new Error(resB.error.message);
    userBId = resB.data.user.id;

    const oppRes = await admin
      .from("opportunities")
      .insert({
        source: "ctftime",
        external_id: `rls-${suffix}`,
        title: "Shared CTF Event",
        url: "https://ctf.example.org",
        source_url: "https://ctftime.org/event/999999/",
        mode: "online",
      })
      .select("id")
      .single();
    if (oppRes.error) throw new Error(oppRes.error.message);
    oppId = oppRes.data.id;

    const cardARes = await admin
      .from("hackathon_cards")
      .insert({
        user_id: userAId,
        opportunity_id: oppId,
        source: "ctftime",
        title: "Alice Private Hack",
        status: "saved",
        position: "a0",
        mode: "online",
      })
      .select("id")
      .single();
    if (cardARes.error) throw new Error(cardARes.error.message);
    cardAId = cardARes.data.id;

    const cardBRes = await admin
      .from("hackathon_cards")
      .insert({
        user_id: userBId,
        source: "manual",
        title: "Bob Private Hack",
        status: "building",
        position: "a0",
        mode: "hybrid",
      })
      .select("id")
      .single();
    if (cardBRes.error) throw new Error(cardBRes.error.message);
    cardBId = cardBRes.data.id;

    const dlARes = await admin
      .from("card_deadlines")
      .insert({
        card_id: cardAId,
        kind: "final",
        label: "Final submission",
        due_at: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .select("id")
      .single();
    if (dlARes.error) throw new Error(dlARes.error.message);
    deadlineAId = dlARes.data.id;

    const clARes = await admin
      .from("card_checklist")
      .insert({
        card_id: cardAId,
        text: "Deploy demo",
        position: 0,
      })
      .select("id")
      .single();
    if (clARes.error) throw new Error(clARes.error.message);
    checklistAId = clARes.data.id;

    const tplARes = await admin
      .from("templates")
      .insert({
        user_id: userAId,
        name: "Alice Starter",
        repo_url: "https://github.com/alice/hack-starter",
        stack: ["nextjs", "tailwind"],
      })
      .select("id")
      .single();
    if (tplARes.error) throw new Error(tplARes.error.message);
    templateAId = tplARes.data.id;

    const tplBRes = await admin
      .from("templates")
      .insert({
        user_id: userBId,
        name: "Bob Starter",
        repo_url: "https://github.com/bob/hack-starter",
        stack: ["fastapi"],
      })
      .select("id")
      .single();
    if (tplBRes.error) throw new Error(tplBRes.error.message);
    templateBId = tplBRes.data.id;

    const joinRes = await admin
      .from("card_templates")
      .insert({ card_id: cardAId, template_id: templateAId });
    if (joinRes.error) throw new Error(joinRes.error.message);
  });

  afterAll(async () => {
    if (oppId) {
      await admin.from("opportunities").delete().eq("id", oppId);
    }
    if (userAId) {
      await admin.auth.admin.deleteUser(userAId);
    }
    if (userBId) {
      await admin.auth.admin.deleteUser(userBId);
    }
  });

  async function signInAs(email: string) {
    const client = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw new Error(`Failed sign-in for ${email}: ${error.message}`);
    return client;
  }

  it("allows authenticated users to read opportunities but blocks all client writes", async () => {
    const clientA = await signInAs(emailA);

    const readRes = await clientA.from("opportunities").select("id, title").eq("id", oppId);
    expect(readRes.error).toBeNull();
    expect(readRes.data).toHaveLength(1);

    const insertRes = await clientA.from("opportunities").insert({
      source: "ctftime",
      external_id: `rogue-${suffix}`,
      title: "Rogue Event",
      url: "https://evil.example",
      source_url: "https://ctftime.org/event/1/",
    });
    expect(insertRes.error).not.toBeNull();

    const updateRes = await clientA
      .from("opportunities")
      .update({ title: "Tampered" })
      .eq("id", oppId);
    expect(updateRes.error).not.toBeNull();

    const deleteRes = await clientA.from("opportunities").delete().eq("id", oppId);
    expect(deleteRes.error).not.toBeNull();
  });

  it("prevents anonymous clients from reading opportunities or user tables", async () => {
    const anon = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const oppRes = await anon.from("opportunities").select("id").limit(1);
    expect(oppRes.error).not.toBeNull();

    const cardRes = await anon.from("hackathon_cards").select("id").limit(1);
    expect(cardRes.error).not.toBeNull();
  });

  it("isolates hackathon_cards, card_deadlines, card_checklist, templates, and card_templates between users", async () => {
    const clientA = await signInAs(emailA);
    const clientB = await signInAs(emailB);

    // User A sees only own rows
    const aCards = await clientA.from("hackathon_cards").select("id, user_id");
    expect(aCards.error).toBeNull();
    expect(aCards.data?.map((r) => r.id)).toEqual([cardAId]);

    // User B cannot read Alice's card, deadline, checklist, template, or card_template
    const bReadCards = await clientB.from("hackathon_cards").select("id").eq("id", cardAId);
    expect(bReadCards.error).toBeNull();
    expect(bReadCards.data).toEqual([]);

    const bReadDeadlines = await clientB.from("card_deadlines").select("id").eq("id", deadlineAId);
    expect(bReadDeadlines.error).toBeNull();
    expect(bReadDeadlines.data).toEqual([]);

    const bReadChecklist = await clientB.from("card_checklist").select("id").eq("id", checklistAId);
    expect(bReadChecklist.error).toBeNull();
    expect(bReadChecklist.data).toEqual([]);

    const bReadTemplates = await clientB.from("templates").select("id").eq("id", templateAId);
    expect(bReadTemplates.error).toBeNull();
    expect(bReadTemplates.data).toEqual([]);

    const bReadJoin = await clientB.from("card_templates").select("card_id").eq("card_id", cardAId);
    expect(bReadJoin.error).toBeNull();
    expect(bReadJoin.data).toEqual([]);

    // User B cannot inject deadline or checklist into Alice's card
    const bInjectDeadline = await clientB.from("card_deadlines").insert({
      card_id: cardAId,
      kind: "custom",
      label: "Injected",
      due_at: new Date().toISOString(),
    });
    expect(bInjectDeadline.error).not.toBeNull();

    const bInjectChecklist = await clientB.from("card_checklist").insert({
      card_id: cardAId,
      text: "Injected task",
      position: 99,
    });
    expect(bInjectChecklist.error).not.toBeNull();

    // User B cannot attach Alice's template to Bob's card, or Bob's template to Alice's card
    const bCrossAttach1 = await clientB.from("card_templates").insert({
      card_id: cardBId,
      template_id: templateAId,
    });
    expect(bCrossAttach1.error).not.toBeNull();

    const bCrossAttach2 = await clientB.from("card_templates").insert({
      card_id: cardAId,
      template_id: templateBId,
    });
    expect(bCrossAttach2.error).not.toBeNull();

    // User B cannot update or delete Alice's card or deadline
    const bUpdateCard = await clientB
      .from("hackathon_cards")
      .update({ title: "Hijacked" })
      .eq("id", cardAId)
      .select("id");
    expect(bUpdateCard.data).toEqual([]);

    const bDeleteDeadline = await clientB
      .from("card_deadlines")
      .delete()
      .eq("id", deadlineAId)
      .select("id");
    expect(bDeleteDeadline.data).toEqual([]);
  });

  it("enforces github.com-only repo_url check constraint on templates", async () => {
    const clientA = await signInAs(emailA);

    const badUrl = await clientA.from("templates").insert({
      user_id: userAId,
      name: "Non-GitHub",
      repo_url: "https://gitlab.com/alice/hack-starter",
    });
    expect(badUrl.error).not.toBeNull();

    const badScheme = await clientA.from("templates").insert({
      user_id: userAId,
      name: "HTTP GitHub",
      repo_url: "http://github.com/alice/hack-starter",
    });
    expect(badScheme.error).not.toBeNull();
  });
});
