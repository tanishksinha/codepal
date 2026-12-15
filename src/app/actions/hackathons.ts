"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Database } from "@/lib/db/types";
import {
  getUserHackathonBoardData,
  type HackathonCardView,
  type HackathonChecklistItemView,
  type TemplateView,
} from "@/lib/db/hackathons";
import { reconcileUserDeadlineOutbox } from "@/lib/db/reminders";
import {
  DEFAULT_CHECKLIST_ITEMS,
  deriveSourceLabel,
  type DeadlineKind,
  type HackathonCardDeadline,
  type HackathonMode,
  type HackathonOutcome,
  type HackathonSource,
  type HackathonStatus,
} from "@/lib/hackathons/deadlines";
import { generatePositionBetween } from "@/lib/hackathons/fractional-index";
import { parseGitHubTemplateUrl } from "@/lib/hackathons/templates";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ActiveStatusSchema = z.enum(["saved", "registered", "building", "submitted"]);
const ModeSchema = z.enum(["online", "offline", "hybrid"]);
const SourceSchema = z.enum(["manual", "link", "ctftime", "devpost"]);
const OutcomeSchema = z.enum(["won", "placed", "submitted", "did_not_submit", "skipped"]);
const DeadlineKindSchema = z.enum(["idea", "final", "event", "custom"]);

const OptionalHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .nullable()
  .optional()
  .transform((val) => {
    if (!val) return null;
    try {
      const parsed = new URL(val);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  });

const InitialDeadlineInputSchema = z.object({
  kind: DeadlineKindSchema,
  label: z.string().trim().min(1).max(120),
  dueAt: z.iso.datetime({ offset: true }),
});

const CreateCardSchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(200),
  url: OptionalHttpUrlSchema,
  source: SourceSchema.default("manual"),
  sourceUrl: OptionalHttpUrlSchema,
  opportunityId: z.uuid().nullable().optional(),
  status: ActiveStatusSchema.default("saved"),
  mode: ModeSchema.default("online"),
  location: z.string().trim().max(200).nullable().optional(),
  prizeText: z.string().trim().max(300).nullable().optional(),
  eligibility: z.string().trim().max(300).nullable().optional(),
  teamNotes: z.string().max(4000).optional(),
  notes: z.string().max(20000).optional(),
  deadlines: z.array(InitialDeadlineInputSchema).max(10).optional(),
});

const UpdateCardSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1).max(200).optional(),
  url: OptionalHttpUrlSchema,
  status: ActiveStatusSchema.optional(),
  mode: ModeSchema.optional(),
  location: z.string().trim().max(200).nullable().optional(),
  prizeText: z.string().trim().max(300).nullable().optional(),
  eligibility: z.string().trim().max(300).nullable().optional(),
  teamNotes: z.string().max(4000).optional(),
  notes: z.string().max(20000).optional(),
});

const MoveCardSchema = z.object({
  id: z.uuid(),
  status: ActiveStatusSchema,
  position: z.string().min(1).max(256),
});

const ArchiveCardSchema = z.object({
  id: z.uuid(),
  outcome: OutcomeSchema,
});

const CardIdSchema = z.object({
  id: z.uuid(),
});

const AddDeadlineSchema = z.object({
  cardId: z.uuid(),
  kind: DeadlineKindSchema,
  label: z.string().trim().min(1, "Enter a deadline label.").max(120),
  dueAt: z.iso.datetime({ offset: true }),
});

const UpdateDeadlineSchema = z.object({
  id: z.uuid(),
  kind: DeadlineKindSchema.optional(),
  label: z.string().trim().min(1).max(120).optional(),
  dueAt: z.iso.datetime({ offset: true }).optional(),
  done: z.boolean().optional(),
});

const AddChecklistSchema = z.object({
  cardId: z.uuid(),
  text: z.string().trim().min(1, "Enter a checklist item.").max(240),
});

const UpdateChecklistSchema = z.object({
  id: z.uuid(),
  text: z.string().trim().min(1).max(240).optional(),
  done: z.boolean().optional(),
});

const CreateTemplateSchema = z.object({
  name: z.string().trim().min(1, "Enter a template name.").max(120),
  repoUrl: z.string().trim().min(1).max(500),
  stack: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
  notes: z.string().max(2000).default(""),
});

const UpdateTemplateSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  repoUrl: z.string().trim().min(1).max(500),
  stack: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
  notes: z.string().max(2000).default(""),
});

const CardTemplateSchema = z.object({
  cardId: z.uuid(),
  templateId: z.uuid(),
});

async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  return { supabase, user };
}

async function computeAppendPosition(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string,
  status: HackathonStatus,
): Promise<string> {
  const { data } = await supabase
    .from("hackathon_cards")
    .select("position")
    .eq("user_id", userId)
    .eq("status", status)
    .order("position", { ascending: false })
    .limit(1);

  const lastPos = data?.[0]?.position ?? null;
  return generatePositionBetween(lastPos, null);
}

export async function createHackathonCard(
  input: z.input<typeof CreateCardSchema>,
): Promise<{ ok: true; card: HackathonCardView } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CreateCardSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid card details." };
  }

  const data = parsed.data;
  const position = await computeAppendPosition(auth.supabase, auth.user.id, data.status);

  const { data: insertedCard, error: insertErr } = await auth.supabase
    .from("hackathon_cards")
    .insert({
      user_id: auth.user.id,
      opportunity_id: data.opportunityId ?? null,
      source: data.source,
      source_url: data.sourceUrl ?? null,
      title: data.title,
      url: data.url ?? null,
      status: data.status,
      position,
      mode: data.mode,
      location: data.location || null,
      prize_text: data.prizeText || null,
      eligibility: data.eligibility || null,
      team_notes: data.teamNotes ?? "",
      notes: data.notes ?? "",
    })
    .select(
      "id, opportunity_id, source, source_url, title, url, status, position, mode, location, prize_text, eligibility, team_notes, notes, outcome, updated_at",
    )
    .single();

  if (insertErr) {
    return { ok: false, error: "Could not create hackathon card." };
  }

  // Insert SPEC §8.4 default 6 checklist items
  const defaultChecklistRows = DEFAULT_CHECKLIST_ITEMS.map((text, idx) => ({
    card_id: insertedCard.id,
    text,
    done: false,
    position: idx,
  }));

  const [checklistRes, deadlinesRes] = await Promise.all([
    auth.supabase
      .from("card_checklist")
      .insert(defaultChecklistRows)
      .select("id, text, done, position")
      .order("position", { ascending: true }),
    data.deadlines && data.deadlines.length > 0
      ? auth.supabase
          .from("card_deadlines")
          .insert(
            data.deadlines.map((dl) => ({
              card_id: insertedCard.id,
              kind: dl.kind,
              label: dl.label,
              due_at: dl.dueAt,
              done: false,
            })),
          )
          .select("id, kind, label, due_at, done")
          .order("due_at", { ascending: true })
      : Promise.resolve({
          data: [] as Array<{
            id: string;
            kind: string;
            label: string;
            due_at: string;
            done: boolean;
          }>,
        }),
  ]);

  if (data.deadlines && data.deadlines.length > 0) {
    await reconcileUserDeadlineOutbox(auth.user.id);
  }

  revalidatePath("/hackathons");
  revalidatePath("/today");

  const source = insertedCard.source as HackathonSource;
  const card: HackathonCardView = {
    id: insertedCard.id,
    opportunityId: insertedCard.opportunity_id,
    source,
    sourceLabel: deriveSourceLabel(source, insertedCard.url),
    sourceUrl: insertedCard.source_url,
    title: insertedCard.title,
    url: insertedCard.url,
    status: insertedCard.status as HackathonStatus,
    position: insertedCard.position,
    mode: insertedCard.mode as HackathonMode,
    location: insertedCard.location,
    prizeText: insertedCard.prize_text,
    eligibility: insertedCard.eligibility,
    teamNotes: insertedCard.team_notes,
    notes: insertedCard.notes,
    outcome: (insertedCard.outcome as HackathonOutcome | null) ?? null,
    deadlines: (deadlinesRes.data ?? []).map((d) => ({
      id: d.id,
      kind: d.kind as DeadlineKind,
      label: d.label,
      dueAt: d.due_at,
      done: d.done,
    })),
    checklist: (checklistRes.data ?? []).map((item) => ({
      id: item.id,
      text: item.text,
      done: item.done,
      position: item.position,
    })),
    templateIds: [],
    updatedAt: insertedCard.updated_at,
  };

  return { ok: true, card };
}

export async function updateHackathonCard(
  input: z.input<typeof UpdateCardSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = UpdateCardSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid card update." };
  }

  const { id, ...fields } = parsed.data;
  const patch: Database["public"]["Tables"]["hackathon_cards"]["Update"] = {};
  if (fields.title !== undefined) patch.title = fields.title;
  if ("url" in input) patch.url = fields.url;
  if (fields.status !== undefined) patch.status = fields.status;
  if (fields.mode !== undefined) patch.mode = fields.mode;
  if (fields.location !== undefined) patch.location = fields.location || null;
  if (fields.prizeText !== undefined) patch.prize_text = fields.prizeText || null;
  if (fields.eligibility !== undefined) patch.eligibility = fields.eligibility || null;
  if (fields.teamNotes !== undefined) patch.team_notes = fields.teamNotes;
  if (fields.notes !== undefined) patch.notes = fields.notes;

  if (Object.keys(patch).length === 0) return { ok: true };

  const { error } = await auth.supabase
    .from("hackathon_cards")
    .update(patch)
    .eq("id", id)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not save card changes." };
  }

  if (fields.title !== undefined || "url" in input || fields.status !== undefined) {
    await reconcileUserDeadlineOutbox(auth.user.id);
  }

  revalidatePath("/hackathons");
  revalidatePath("/today");
  return { ok: true };
}

export async function moveHackathonCard(
  input: z.input<typeof MoveCardSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = MoveCardSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid move payload." };
  }

  const { error } = await auth.supabase
    .from("hackathon_cards")
    .update({
      status: parsed.data.status,
      position: parsed.data.position,
      outcome: null,
    })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not move card." };
  }

  revalidatePath("/hackathons");
  revalidatePath("/today");
  return { ok: true };
}

export async function archiveHackathonCard(
  input: z.input<typeof ArchiveCardSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = ArchiveCardSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Pick an archive outcome." };
  }

  const { error } = await auth.supabase
    .from("hackathon_cards")
    .update({
      status: "archived",
      outcome: parsed.data.outcome,
    })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not archive card." };
  }

  await reconcileUserDeadlineOutbox(auth.user.id);
  revalidatePath("/hackathons");
  revalidatePath("/today");
  return { ok: true };
}

export async function restoreHackathonCard(
  input: z.input<typeof CardIdSchema>,
): Promise<{ ok: true; position: string } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CardIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid card id." };

  const position = await computeAppendPosition(auth.supabase, auth.user.id, "saved");
  const { error } = await auth.supabase
    .from("hackathon_cards")
    .update({
      status: "saved",
      outcome: null,
      position,
    })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not restore card." };
  }

  await reconcileUserDeadlineOutbox(auth.user.id);
  revalidatePath("/hackathons");
  revalidatePath("/today");
  return { ok: true, position };
}

export async function deleteHackathonCard(
  input: z.input<typeof CardIdSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CardIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid card id." };

  const { error } = await auth.supabase
    .from("hackathon_cards")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not delete card." };
  }

  await reconcileUserDeadlineOutbox(auth.user.id);
  revalidatePath("/hackathons");
  revalidatePath("/today");
  return { ok: true };
}

export async function addCardDeadline(
  input: z.input<typeof AddDeadlineSchema>,
): Promise<{ ok: true; deadline: HackathonCardDeadline } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = AddDeadlineSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid deadline." };
  }

  const { data, error } = await auth.supabase
    .from("card_deadlines")
    .insert({
      card_id: parsed.data.cardId,
      kind: parsed.data.kind,
      label: parsed.data.label,
      due_at: parsed.data.dueAt,
      done: false,
    })
    .select("id, kind, label, due_at, done")
    .single();

  if (error) {
    return { ok: false, error: "Could not add deadline." };
  }

  await reconcileUserDeadlineOutbox(auth.user.id);
  revalidatePath("/hackathons");
  revalidatePath("/today");

  return {
    ok: true,
    deadline: {
      id: data.id,
      kind: data.kind as DeadlineKind,
      label: data.label,
      dueAt: data.due_at,
      done: data.done,
    },
  };
}

export async function updateCardDeadline(
  input: z.input<typeof UpdateDeadlineSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = UpdateDeadlineSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid deadline update." };
  }

  const patch: Database["public"]["Tables"]["card_deadlines"]["Update"] = {};
  if (parsed.data.kind !== undefined) patch.kind = parsed.data.kind;
  if (parsed.data.label !== undefined) patch.label = parsed.data.label;
  if (parsed.data.dueAt !== undefined) patch.due_at = parsed.data.dueAt;
  if (parsed.data.done !== undefined) patch.done = parsed.data.done;

  if (Object.keys(patch).length === 0) return { ok: true };

  const { error } = await auth.supabase
    .from("card_deadlines")
    .update(patch)
    .eq("id", parsed.data.id);

  if (error) {
    return { ok: false, error: "Could not update deadline." };
  }

  await reconcileUserDeadlineOutbox(auth.user.id);
  revalidatePath("/hackathons");
  revalidatePath("/today");
  return { ok: true };
}

export async function deleteCardDeadline(
  input: z.input<typeof CardIdSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CardIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid deadline id." };

  const { error } = await auth.supabase.from("card_deadlines").delete().eq("id", parsed.data.id);
  if (error) {
    return { ok: false, error: "Could not remove deadline." };
  }

  await reconcileUserDeadlineOutbox(auth.user.id);
  revalidatePath("/hackathons");
  revalidatePath("/today");
  return { ok: true };
}

export async function addChecklistItem(
  input: z.input<typeof AddChecklistSchema>,
): Promise<{ ok: true; item: HackathonChecklistItemView } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = AddChecklistSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid checklist item." };
  }

  const { data: last } = await auth.supabase
    .from("card_checklist")
    .select("position")
    .eq("card_id", parsed.data.cardId)
    .order("position", { ascending: false })
    .limit(1);

  const nextPos = (last?.[0]?.position ?? -1) + 1;
  const { data, error } = await auth.supabase
    .from("card_checklist")
    .insert({
      card_id: parsed.data.cardId,
      text: parsed.data.text,
      done: false,
      position: nextPos,
    })
    .select("id, text, done, position")
    .single();

  if (error) {
    return { ok: false, error: "Could not add checklist item." };
  }

  revalidatePath("/hackathons");
  return { ok: true, item: data };
}

export async function updateChecklistItem(
  input: z.input<typeof UpdateChecklistSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = UpdateChecklistSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid checklist update." };

  const patch: Database["public"]["Tables"]["card_checklist"]["Update"] = {};
  if (parsed.data.text !== undefined) patch.text = parsed.data.text;
  if (parsed.data.done !== undefined) patch.done = parsed.data.done;
  if (Object.keys(patch).length === 0) return { ok: true };

  const { error } = await auth.supabase
    .from("card_checklist")
    .update(patch)
    .eq("id", parsed.data.id);

  if (error) return { ok: false, error: "Could not update checklist item." };

  revalidatePath("/hackathons");
  return { ok: true };
}

export async function deleteChecklistItem(
  input: z.input<typeof CardIdSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CardIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid checklist item id." };

  const { error } = await auth.supabase.from("card_checklist").delete().eq("id", parsed.data.id);
  if (error) return { ok: false, error: "Could not delete checklist item." };

  revalidatePath("/hackathons");
  return { ok: true };
}

export async function createTemplate(
  input: z.input<typeof CreateTemplateSchema>,
): Promise<{ ok: true; template: TemplateView } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CreateTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid template details." };
  }

  const gh = parseGitHubTemplateUrl(parsed.data.repoUrl);
  if (!gh) {
    return {
      ok: false,
      error: "Only https://github.com/<owner>/<repo> template URLs are accepted.",
    };
  }

  const { data, error } = await auth.supabase
    .from("templates")
    .insert({
      user_id: auth.user.id,
      name: parsed.data.name,
      repo_url: gh.canonicalUrl,
      stack: parsed.data.stack,
      notes: parsed.data.notes,
    })
    .select("id, name, repo_url, stack, notes")
    .single();

  if (error) {
    return { ok: false, error: "Could not save template." };
  }

  revalidatePath("/hackathons");
  return {
    ok: true,
    template: {
      id: data.id,
      name: data.name,
      repoUrl: data.repo_url,
      stack: [...data.stack],
      notes: data.notes,
    },
  };
}

export async function updateTemplate(
  input: z.input<typeof UpdateTemplateSchema>,
): Promise<{ ok: true; template: TemplateView } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = UpdateTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid template details." };
  }

  const gh = parseGitHubTemplateUrl(parsed.data.repoUrl);
  if (!gh) {
    return {
      ok: false,
      error: "Only https://github.com/<owner>/<repo> template URLs are accepted.",
    };
  }

  const { data, error } = await auth.supabase
    .from("templates")
    .update({
      name: parsed.data.name,
      repo_url: gh.canonicalUrl,
      stack: parsed.data.stack,
      notes: parsed.data.notes,
    })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id)
    .select("id, name, repo_url, stack, notes")
    .single();

  if (error) {
    return { ok: false, error: "Could not update template." };
  }

  revalidatePath("/hackathons");
  return {
    ok: true,
    template: {
      id: data.id,
      name: data.name,
      repoUrl: data.repo_url,
      stack: [...data.stack],
      notes: data.notes,
    },
  };
}

export async function deleteTemplate(
  input: z.input<typeof CardIdSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CardIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid template id." };

  const { error } = await auth.supabase
    .from("templates")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id);

  if (error) return { ok: false, error: "Could not delete template." };

  revalidatePath("/hackathons");
  return { ok: true };
}

export async function attachTemplateToCard(
  input: z.input<typeof CardTemplateSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CardTemplateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid attachment." };

  const { error } = await auth.supabase.from("card_templates").upsert(
    {
      card_id: parsed.data.cardId,
      template_id: parsed.data.templateId,
    },
    { onConflict: "card_id,template_id", ignoreDuplicates: true },
  );

  if (error) return { ok: false, error: "Could not attach template." };

  revalidatePath("/hackathons");
  return { ok: true };
}

export async function detachTemplateFromCard(
  input: z.input<typeof CardTemplateSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = CardTemplateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid attachment." };

  const { error } = await auth.supabase
    .from("card_templates")
    .delete()
    .eq("card_id", parsed.data.cardId)
    .eq("template_id", parsed.data.templateId);

  if (error) return { ok: false, error: "Could not detach template." };

  revalidatePath("/hackathons");
  return { ok: true };
}

export async function reloadHackathonBoardData(): Promise<
  | {
      ok: true;
      activeCards: HackathonCardView[];
      archivedCards: HackathonCardView[];
      templates: TemplateView[];
    }
  | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };
  const board = await getUserHackathonBoardData(auth.supabase, auth.user.id);
  return { ok: true, ...board };
}
