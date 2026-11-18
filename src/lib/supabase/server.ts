import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getClientEnv } from "@/env/client";
import type { Database } from "@/lib/db/types";

export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const env = getClientEnv();
  const isProd = process.env.NODE_ENV === "production";

  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, {
                ...options,
                sameSite: options.sameSite ?? "lax",
                secure: options.secure ?? isProd,
                path: options.path ?? "/",
              });
            }
          } catch {
            // Ignored when called from a Server Component render; proxy.ts refreshes cookies.
          }
        },
      },
    },
  );
}
