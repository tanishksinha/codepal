"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getClientEnv } from "@/env/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const OAuthProviderSchema = z.enum(["github", "google"]);

export async function signInWithOAuthAction(formData: FormData): Promise<void> {
  const parsed = OAuthProviderSchema.safeParse(formData.get("provider"));
  if (!parsed.success) {
    redirect("/?error=invalid_provider");
  }

  const env = getClientEnv();
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: parsed.data,
    options: {
      redirectTo: `${env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
    },
  });

  if (error || !data.url) {
    redirect("/?error=oauth_init_failed");
  }

  redirect(data.url);
}
