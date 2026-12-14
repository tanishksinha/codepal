import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getClientEnv } from "@/env/client";
import { getServerEnv } from "@/env/server";
import type { Database } from "@/lib/db/types";

let adminClient: SupabaseClient<Database> | null = null;

/**
 * Service-role Supabase client for server-only background syncs, shared cache writes,
 * handle-change resets, and ICS token lookup. Never import from client code.
 */
export function createSupabaseAdminClient(): SupabaseClient<Database> {
  if (!adminClient) {
    const clientEnv = getClientEnv();
    const serverEnv = getServerEnv();
    const secretKey = serverEnv.SUPABASE_SECRET_KEY;
    if (!secretKey) {
      throw new Error("SUPABASE_SECRET_KEY is required on the server");
    }
    adminClient = createClient<Database>(clientEnv.NEXT_PUBLIC_SUPABASE_URL, secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return adminClient;
}
