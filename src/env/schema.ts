import { z } from "zod";

export const ClientEnvSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url().transform((val) => val.replace(/\/+$/, "")),
  NEXT_PUBLIC_SUPABASE_URL: z.url().transform((val) => val.replace(/\/+$/, "")),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().min(1).optional(),
});

export type ClientEnv = z.infer<typeof ClientEnvSchema>;

export function parseClientEnv(raw: Record<string, string | undefined>): ClientEnv {
  const parsed = ClientEnvSchema.safeParse({
    NEXT_PUBLIC_SITE_URL: raw.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_SUPABASE_URL: raw.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: raw.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: raw.NEXT_PUBLIC_VAPID_PUBLIC_KEY || undefined,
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
  // Phase 3: Notifications & Reminders (all optional so builds pass before keys are provisioned)
  NOTIFICATIONS_ENCRYPTION_KEY: z.string().min(1).optional(),
  NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS: z.string().min(1).optional(),
  TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
  TELEGRAM_BOT_USERNAME: z.string().min(1).optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().min(16).optional(),
  TELEGRAM_API_BASE: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
  DISCORD_WEBHOOK_ALLOW_ORIGIN: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).optional(),
  RESEND_API_BASE: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(3).optional(),
  WEBPUSH_ALLOW_LOCAL_ENDPOINT: z.enum(["true", "false"]).optional(),
  // Phase 4: Hackathons & Opportunities
  FEATURE_OPPORTUNITIES_DEVPOST: z.enum(["true", "false"]).optional(),
  CTFTIME_API_BASE: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
  DEVPOST_API_BASE: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
  UNFURL_ALLOW_ORIGIN: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
  // Phase 5: GitHub contribution calendar (optional; public data fine-grained PAT)
  GITHUB_TOKEN: z.string().min(1).optional(),
  GITHUB_API_BASE: z
    .url()
    .transform((val) => val.replace(/\/+$/, ""))
    .optional(),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

const NON_PROD_ONLY_OVERRIDES = [
  "UNFURL_ALLOW_ORIGIN",
  "CTFTIME_API_BASE",
  "DEVPOST_API_BASE",
] as const;

export function parseServerEnv(raw: Record<string, string | undefined>): ServerEnv {
  const isProdOrVercel = raw.NODE_ENV === "production" || Boolean(raw.VERCEL_ENV?.trim());
  if (isProdOrVercel) {
    const forbidden = NON_PROD_ONLY_OVERRIDES.filter((key) => Boolean(raw[key]?.trim()));
    if (forbidden.length > 0) {
      throw new Error(
        `Invalid server environment variables: ${forbidden.join(", ")} not permitted in production or Vercel environments.`,
      );
    }
  }

  if (raw.VERCEL_ENV?.trim() && raw.GITHUB_API_BASE?.trim()) {
    throw new Error(
      "Invalid server environment variables: GITHUB_API_BASE not permitted in Vercel environments.",
    );
  }

  const parsed = ServerEnvSchema.safeParse({
    UPSTASH_REDIS_REST_URL: raw.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: raw.UPSTASH_REDIS_REST_TOKEN,
    SUPABASE_SECRET_KEY: raw.SUPABASE_SECRET_KEY || undefined,
    CRON_SECRET: raw.CRON_SECRET || undefined,
    CODEFORCES_API_BASE: raw.CODEFORCES_API_BASE || undefined,
    NOTIFICATIONS_ENCRYPTION_KEY: raw.NOTIFICATIONS_ENCRYPTION_KEY || undefined,
    NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS: raw.NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS || undefined,
    TELEGRAM_BOT_TOKEN: raw.TELEGRAM_BOT_TOKEN || undefined,
    TELEGRAM_BOT_USERNAME: raw.TELEGRAM_BOT_USERNAME || undefined,
    TELEGRAM_WEBHOOK_SECRET: raw.TELEGRAM_WEBHOOK_SECRET || undefined,
    TELEGRAM_API_BASE: raw.TELEGRAM_API_BASE || undefined,
    DISCORD_WEBHOOK_ALLOW_ORIGIN: raw.DISCORD_WEBHOOK_ALLOW_ORIGIN || undefined,
    RESEND_API_KEY: raw.RESEND_API_KEY || undefined,
    EMAIL_FROM: raw.EMAIL_FROM || undefined,
    RESEND_API_BASE: raw.RESEND_API_BASE || undefined,
    VAPID_PRIVATE_KEY: raw.VAPID_PRIVATE_KEY || undefined,
    VAPID_SUBJECT: raw.VAPID_SUBJECT || undefined,
    WEBPUSH_ALLOW_LOCAL_ENDPOINT: raw.WEBPUSH_ALLOW_LOCAL_ENDPOINT || undefined,
    FEATURE_OPPORTUNITIES_DEVPOST: raw.FEATURE_OPPORTUNITIES_DEVPOST || undefined,
    CTFTIME_API_BASE: raw.CTFTIME_API_BASE || undefined,
    DEVPOST_API_BASE: raw.DEVPOST_API_BASE || undefined,
    UNFURL_ALLOW_ORIGIN: raw.UNFURL_ALLOW_ORIGIN || undefined,
    GITHUB_TOKEN: raw.GITHUB_TOKEN || undefined,
    GITHUB_API_BASE: raw.GITHUB_API_BASE || undefined,
  });

  if (!parsed.success) {
    const formatted = z.prettifyError(parsed.error);
    throw new Error(`Invalid server environment variables:\n${formatted}`);
  }

  return parsed.data;
}
