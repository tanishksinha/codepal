import "server-only";
import crypto from "node:crypto";
import { z } from "zod";
import { readBoundedText } from "@/lib/net/provider-limiters";
import type { SlotLimiter } from "@/lib/net/slot-limiter";

const DEFAULT_TELEGRAM_API_BASE = "https://api.telegram.org";
const REQUEST_TIMEOUT_MS = 5_000;

export const TelegramSendMessageOkSchema = z.object({
  ok: z.literal(true),
  result: z.object({
    message_id: z.number().int(),
  }),
});

export const TelegramErrorResponseSchema = z.object({
  ok: z.literal(false),
  error_code: z.number().int().optional(),
  description: z.string().optional(),
  parameters: z
    .object({
      retry_after: z.number().positive().optional(),
    })
    .optional(),
});

export const TelegramSendMessageResponseSchema = z.union([
  TelegramSendMessageOkSchema,
  TelegramErrorResponseSchema,
]);

export const TelegramSetWebhookResponseSchema = z.object({
  ok: z.boolean(),
  result: z.boolean().optional(),
  description: z.string().optional(),
});

export const TelegramUpdateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      message_id: z.number().int(),
      text: z.string().optional(),
      from: z
        .object({
          id: z.number().int(),
          username: z.string().optional(),
          first_name: z.string().optional(),
        })
        .optional(),
      chat: z.object({
        id: z.number().int(),
        type: z.string(),
        username: z.string().optional(),
      }),
    })
    .optional(),
});

export type TelegramUpdate = z.infer<typeof TelegramUpdateSchema>;

export interface TelegramSendResult {
  ok: boolean;
  retryable?: boolean;
  retryAfterMs?: number;
  permanentGone?: boolean;
  error?: string;
}

/** Timing-safe comparison for Telegram's `X-Telegram-Bot-Api-Secret-Token` header. */
export function verifyTelegramWebhookSecret(
  headerValue: string | null,
  expectedSecret: string,
): boolean {
  if (!headerValue || !expectedSecret) return false;
  const providedBuf = Buffer.from(headerValue, "utf8");
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/** Extracts the one-time deep-link token from `/start <token>`. */
export function extractTelegramStartToken(text: string | undefined): string | null {
  if (!text) return null;
  const match = /^\/start(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]{16,128})\s*$/.exec(text.trim());
  return match?.[1] ?? null;
}

export async function sendTelegramMessage(input: {
  botToken: string;
  chatId: string;
  text: string;
  apiBase?: string;
  limiter?: SlotLimiter;
}): Promise<TelegramSendResult> {
  const base = (input.apiBase ?? DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, "");
  const url = `${base}/bot${input.botToken}/sendMessage`;

  if (input.limiter) {
    await input.limiter.acquire();
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: input.chatId,
        text: input.text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return { ok: false, retryable: true, error: `Telegram request failed: ${msg}` };
  }

  let rawJson: unknown = null;
  try {
    const rawText = await readBoundedText(response);
    rawJson = rawText ? (JSON.parse(rawText) as unknown) : null;
  } catch {
    return {
      ok: false,
      retryable: response.status >= 500,
      error: `Telegram returned invalid JSON (HTTP ${String(response.status)})`,
    };
  }

  const parsed = TelegramSendMessageResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    return {
      ok: false,
      retryable: response.status >= 500,
      error: `Telegram response failed validation (HTTP ${String(response.status)})`,
    };
  }

  if (parsed.data.ok) {
    return { ok: true };
  }

  const code = parsed.data.error_code ?? response.status;
  const desc = parsed.data.description ?? `HTTP ${String(code)}`;

  if (code === 429) {
    const retryAfterSec = parsed.data.parameters?.retry_after;
    return {
      ok: false,
      retryable: true,
      retryAfterMs: retryAfterSec ? Math.ceil(retryAfterSec * 1000) : undefined,
      error: `Telegram rate limited: ${desc}`,
    };
  }

  if (code >= 500) {
    return { ok: false, retryable: true, error: `Telegram server error: ${desc}` };
  }

  // 403 Forbidden (bot blocked) or 400 chat not found: permanent failure, counts toward failure_count
  return {
    ok: false,
    retryable: false,
    error: `Telegram error (${String(code)}): ${desc}`,
  };
}

export async function setTelegramWebhook(input: {
  botToken: string;
  webhookUrl: string;
  secretToken: string;
  apiBase?: string;
}): Promise<{ ok: boolean; description?: string }> {
  const base = (input.apiBase ?? DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, "");
  const url = `${base}/bot${input.botToken}/setWebhook`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: input.webhookUrl,
      secret_token: input.secretToken,
      allowed_updates: ["message"],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const rawText = await readBoundedText(response);
  const parsed = TelegramSetWebhookResponseSchema.safeParse(JSON.parse(rawText) as unknown);
  if (!parsed.success) {
    return { ok: false, description: `Unexpected response (HTTP ${String(response.status)})` };
  }
  return { ok: parsed.data.ok, description: parsed.data.description };
}
