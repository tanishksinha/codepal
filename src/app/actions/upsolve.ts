"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ItemIdSchema = z.uuid();

const SnoozeSchema = z.object({
  id: ItemIdSchema,
  days: z.union([z.literal(1), z.literal(3), z.literal(7)]),
});

const NoteSchema = z.object({
  id: ItemIdSchema,
  notes: z.string().max(2000),
});

export type ActionResult = { ok: true } | { ok: false; error: string };

async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  return { supabase, user };
}

export async function markUpsolveSolved(rawId: string): Promise<ActionResult> {
  const id = ItemIdSchema.safeParse(rawId);
  if (!id.success) return { ok: false, error: "Invalid item id" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const { error } = await auth.supabase
    .from("upsolve_items")
    .update({
      status: "solved",
      solved_at: new Date().toISOString(),
      snoozed_until: null,
    })
    .eq("id", id.data)
    .eq("user_id", auth.user.id);

  if (error) return { ok: false, error: "Failed to mark problem solved" };

  revalidatePath("/upsolve");
  revalidatePath("/today");
  return { ok: true };
}

export async function snoozeUpsolveItem(raw: {
  id: string;
  days: 1 | 3 | 7;
}): Promise<ActionResult> {
  const parsed = SnoozeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid snooze input" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const snoozedUntil = new Date(Date.now() + parsed.data.days * 86_400_000).toISOString();
  const { error } = await auth.supabase
    .from("upsolve_items")
    .update({
      status: "snoozed",
      snoozed_until: snoozedUntil,
    })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id);

  if (error) return { ok: false, error: "Failed to snooze item" };

  revalidatePath("/upsolve");
  revalidatePath("/today");
  return { ok: true };
}

export async function dismissUpsolveItem(rawId: string): Promise<ActionResult> {
  const id = ItemIdSchema.safeParse(rawId);
  if (!id.success) return { ok: false, error: "Invalid item id" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const { error } = await auth.supabase
    .from("upsolve_items")
    .update({
      status: "dismissed",
      snoozed_until: null,
    })
    .eq("id", id.data)
    .eq("user_id", auth.user.id);

  if (error) return { ok: false, error: "Failed to dismiss item" };

  revalidatePath("/upsolve");
  revalidatePath("/today");
  return { ok: true };
}

export async function restoreUpsolveItem(rawId: string): Promise<ActionResult> {
  const id = ItemIdSchema.safeParse(rawId);
  if (!id.success) return { ok: false, error: "Invalid item id" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const { error } = await auth.supabase
    .from("upsolve_items")
    .update({
      status: "pending",
      snoozed_until: null,
      solved_at: null,
    })
    .eq("id", id.data)
    .eq("user_id", auth.user.id);

  if (error) return { ok: false, error: "Failed to restore item" };

  revalidatePath("/upsolve");
  revalidatePath("/today");
  return { ok: true };
}

export async function saveUpsolveNote(raw: { id: string; notes: string }): Promise<ActionResult> {
  const parsed = NoteSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Notes must be 2,000 characters or fewer" };

  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const { error } = await auth.supabase
    .from("upsolve_items")
    .update({ notes: parsed.data.notes })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.user.id);

  if (error) return { ok: false, error: "Failed to save note" };

  revalidatePath("/upsolve");
  revalidatePath("/today");
  return { ok: true };
}
