import { type ClientEnv, parseClientEnv } from "./schema";

export { type ClientEnv, parseClientEnv };

let cachedClientEnv: ClientEnv | null = null;

export function getClientEnv(): ClientEnv {
  if (!cachedClientEnv) {
    cachedClientEnv = parseClientEnv({
      NEXT_PUBLIC_SITE_URL: process.env.SITE_URL_OVERRIDE ?? process.env.NEXT_PUBLIC_SITE_URL,
      NEXT_PUBLIC_SUPABASE_URL:
        process.env.SUPABASE_URL_OVERRIDE ?? process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
        process.env.SUPABASE_PUBLISHABLE_KEY_OVERRIDE ??
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      NEXT_PUBLIC_VAPID_PUBLIC_KEY:
        process.env.VAPID_PUBLIC_KEY_OVERRIDE ?? process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
    });
  }
  return cachedClientEnv;
}
