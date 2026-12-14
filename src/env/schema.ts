import { z } from "zod";

export const ClientEnvSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url().transform((val) => val.replace(/\/+$/, "")),
  NEXT_PUBLIC_SUPABASE_URL: z.url().transform((val) => val.replace(/\/+$/, "")),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

export type ClientEnv = z.infer<typeof ClientEnvSchema>;

export function parseClientEnv(raw: Record<string, string | undefined>): ClientEnv {
  const parsed = ClientEnvSchema.safeParse({
    NEXT_PUBLIC_SITE_URL: raw.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_SUPABASE_URL: raw.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: raw.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });

  if (!parsed.success) {
    const formatted = z.prettifyError(parsed.error);
    throw new Error(`Invalid client environment variables:\n${formatted}`);
  }

  return parsed.data;
}

export const ServerEnvSchema = z.object({
  UPSTASH_REDIS_REST_URL: z.url().transform((val) => val.replace(/\/+$/, "")),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1).optional(),
  CRON_SECRET: z.string().min(16).optional(),
  CODEFORCES_API_BASE: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

export function parseServerEnv(raw: Record<string, string | undefined>): ServerEnv {
  const parsed = ServerEnvSchema.safeParse({
    UPSTASH_REDIS_REST_URL: raw.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: raw.UPSTASH_REDIS_REST_TOKEN,
    SUPABASE_SECRET_KEY: raw.SUPABASE_SECRET_KEY || undefined,
    CRON_SECRET: raw.CRON_SECRET || undefined,
    CODEFORCES_API_BASE: raw.CODEFORCES_API_BASE || undefined,
  });

  if (!parsed.success) {
    const formatted = z.prettifyError(parsed.error);
    throw new Error(`Invalid server environment variables:\n${formatted}`);
  }

  return parsed.data;
}
