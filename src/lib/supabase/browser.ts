import { createBrowserClient } from "@supabase/ssr";
import { getClientEnv } from "@/env/client";
import type { Database } from "@/lib/db/types";

export function createSupabaseBrowserClient() {
  const env = getClientEnv();
  return createBrowserClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}
