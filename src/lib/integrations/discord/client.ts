import "server-only";
import { z } from "zod";
import { readBoundedText } from "@/lib/net/provider-limiters";
import type { SlotLimiter } from "@/lib/net/slot-limiter";

const REQUEST_TIMEOUT_MS = 5_000;
const DISCORD_WEBHOOK_HOSTS = new Set(["discord.com", "discordapp.com"]);
const DISCORD_WEBHOOK_PATH_RE = /^\/api\/(?:v\d+\/)?webhooks\/\d{15,22}\/[A-Za-z0-9_-]{20,128}\/?$/;

export const DiscordRateLimitSchema = z.object({
  message: z.string().optional(),
  retry_after: z.number().nonnegative(),
  global: z.boolean().optional(),
});

export const DiscordErrorSchema = z.object({
  code: z.number().int().optional(),
  message: z.string().optional(),
});

export interface DiscordSendResult {
  ok: boolean;
  retryable?: boolean;
  retryAfterMs?: number;
  permanentGone?: boolean;
  error?: string;
}

/**
 * Validates that a user-supplied Discord webhook URL points exclusively to Discord's official
 * webhook endpoint (blocking SSRF to arbitrary or private hosts). An explicit `extraAllowedOrigin`
 * may be supplied by test/E2E env only.
 */
export function isValidDiscordWebhookUrl(rawUrl: string, extraAllowedOrigin?: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) return false;
  if (!DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname)) return false;

  if (extraAllowedOrigin) {
    try {
      const allowed = new URL(extraAllowedOrigin);
      if (parsed.origin === allowed.origin) {
        return true;
      }
    } catch {
      // Ignore malformed override
    }
  }

  return parsed.protocol === "https:" && DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase());
}

export async function sendDiscordWebhook(input: {
  webhookUrl: string;
  content: string;
  extraAllowedOrigin?: string;
  limiter?: SlotLimiter;
}): Promise<DiscordSendResult> {
  if (!isValidDiscordWebhookUrl(input.webhookUrl, input.extraAllowedOrigin)) {
    return {
      ok: false,
      retryable: false,
      error: "Invalid Discord webhook URL",
    };
  }

  if (input.limiter) {
    await input.limiter.acquire();
  }

  let response: Response;
  try {
    response = await fetch(input.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: input.content }),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return { ok: false, retryable: true, error: `Discord request failed: ${msg}` };
  }

  if (response.status === 204 || response.status === 200) {
    return { ok: true };
  }

  let rawJson: unknown = null;
  try {
    const rawText = await readBoundedText(response);
    rawJson = rawText ? (JSON.parse(rawText) as unknown) : null;
  } catch {
    rawJson = null;
  }

  if (response.status === 429) {
    const parsedRate = DiscordRateLimitSchema.safeParse(rawJson);
    const retryAfterSec = parsedRate.success
      ? parsedRate.data.retry_after
      : Number(response.headers.get("retry-after") ?? "2");
    const retryAfterMs = Number.isFinite(retryAfterSec)
      ? Math.max(500, Math.ceil(retryAfterSec * 1000))
      : 2_000;
    return {
      ok: false,
      retryable: true,
      retryAfterMs,
      error: "Discord rate limited (429)",
    };
  }

  const parsedErr = DiscordErrorSchema.safeParse(rawJson);
  const message =
    parsedErr.success && parsedErr.data.message
      ? parsedErr.data.message
      : `HTTP ${String(response.status)}`;

  if (response.status >= 500) {
    return { ok: false, retryable: true, error: `Discord server error: ${message}` };
  }

  if (response.status === 404 || (parsedErr.success && parsedErr.data.code === 10015)) {
    return {
      ok: false,
      retryable: false,
      permanentGone: true,
      error: `Discord webhook not found: ${message}`,
    };
  }

  return {
    ok: false,
    retryable: false,
    error: `Discord error (${String(response.status)}): ${message}`,
  };
}
