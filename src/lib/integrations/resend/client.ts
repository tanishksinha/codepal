import "server-only";
import { z } from "zod";
import { readBoundedText } from "@/lib/net/provider-limiters";
import type { SlotLimiter } from "@/lib/net/slot-limiter";

const DEFAULT_RESEND_API_BASE = "https://api.resend.com";
const REQUEST_TIMEOUT_MS = 5_000;

export const ResendSuccessSchema = z.object({
  id: z.string().min(1),
});

export const ResendErrorSchema = z.object({
  statusCode: z.number().int().optional(),
  name: z.string().optional(),
  message: z.string().optional(),
});

export interface ResendSendResult {
  ok: boolean;
  id?: string;
  retryable?: boolean;
  retryAfterMs?: number;
  error?: string;
}

export async function sendResendEmail(input: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  apiBase?: string;
  limiter?: SlotLimiter;
}): Promise<ResendSendResult> {
  const base = (input.apiBase ?? DEFAULT_RESEND_API_BASE).replace(/\/+$/, "");
  const url = `${base}/emails`;

  if (input.limiter) {
    await input.limiter.acquire();
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return { ok: false, retryable: true, error: `Resend request failed: ${msg}` };
  }

  let rawJson: unknown = null;
  try {
    const rawText = await readBoundedText(response);
    rawJson = rawText ? (JSON.parse(rawText) as unknown) : null;
  } catch {
    return {
      ok: false,
      retryable: response.status >= 500,
      error: `Resend returned invalid JSON (HTTP ${String(response.status)})`,
    };
  }

  if (response.ok) {
    const parsedOk = ResendSuccessSchema.safeParse(rawJson);
    if (!parsedOk.success) {
      return {
        ok: false,
        retryable: true,
        error: "Resend response missing message id",
      };
    }
    return { ok: true, id: parsedOk.data.id };
  }

  const parsedErr = ResendErrorSchema.safeParse(rawJson);
  const message =
    parsedErr.success && parsedErr.data.message
      ? parsedErr.data.message
      : `HTTP ${String(response.status)}`;

  if (response.status === 429) {
    const retryAfterHeader = Number(response.headers.get("retry-after") ?? "2");
    return {
      ok: false,
      retryable: true,
      retryAfterMs: Number.isFinite(retryAfterHeader)
        ? Math.max(1_000, Math.ceil(retryAfterHeader * 1000))
        : 2_000,
      error: `Resend rate limited: ${message}`,
    };
  }

  if (response.status >= 500) {
    return { ok: false, retryable: true, error: `Resend server error: ${message}` };
  }

  return {
    ok: false,
    retryable: false,
    error: `Resend error (${String(response.status)}): ${message}`,
  };
}
