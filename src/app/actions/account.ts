"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { deleteUserAccount } from "@/lib/db/account";
import { checkTightRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const DELETE_USER_LIMIT = 3;
const DELETE_IP_LIMIT = 5;
const DELETE_WINDOW_SECONDS = 60;

const DeleteAccountSchema = z.object({
  confirmation: z.literal("DELETE", {
    error: "Type DELETE in uppercase to confirm account deletion.",
  }),
});

export async function deleteMyAccount(input: {
  confirmation: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = DeleteAccountSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Type DELETE to confirm account deletion.",
    };
  }

  const reqHeaders = await headers();
  const ip = reqHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
  const ipLimit = await checkTightRateLimit(
    `delete-account:ip:${ip}`,
    DELETE_IP_LIMIT,
    DELETE_WINDOW_SECONDS,
  );
  if (!ipLimit.allowed) {
    return { ok: false, error: "Too many attempts. Please wait a minute and try again." };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "Not authenticated" };
  }

  const userLimit = await checkTightRateLimit(
    `delete-account:user:${user.id}`,
    DELETE_USER_LIMIT,
    DELETE_WINDOW_SECONDS,
  );
  if (!userLimit.allowed) {
    return { ok: false, error: "Too many attempts. Please wait a minute and try again." };
  }

  try {
    await deleteUserAccount(user.id);
    await supabase.auth.signOut();
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not delete account right now. Please try again." };
  }
}
