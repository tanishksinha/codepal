import "server-only";
import { sendNotification } from "web-push";
import { z } from "zod";
import { isPrivateOrLoopbackHost } from "@/lib/net/provider-limiters";
import type { SlotLimiter } from "@/lib/net/slot-limiter";

const REQUEST_TIMEOUT_MS = 5_000;

export const WebPushSubscriptionSchema = z.object({
  endpoint: z.url(),
  keys: z.object({
    p256dh: z.string().min(16).max(512),
    auth: z.string().min(8).max(256),
  }),
});

export type WebPushSubscriptionConfig = z.infer<typeof WebPushSubscriptionSchema>;

export interface WebPushSendResult {
  ok: boolean;
  retryable?: boolean;
  retryAfterMs?: number;
  permanentGone?: boolean;
  error?: string;
}

/**
 * Validates that a browser push subscription endpoint is HTTPS and does not target private/loopback
 * addresses (SSRF guard). `allowLocalEndpoint` is true only when explicitly enabled for E2E fixtures.
 */
export function isValidPushEndpoint(endpoint: string, allowLocalEndpoint = false): boolean {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) return false;

  if (allowLocalEndpoint && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) {
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  }

  if (parsed.protocol !== "https:") return false;
  return !isPrivateOrLoopbackHost(parsed.hostname);
}

interface WebPushHttpError {
  statusCode?: number;
  body?: string;
  headers?: Record<string, string | undefined>;
  message?: string;
}

function isWebPushHttpError(err: unknown): err is WebPushHttpError {
  return typeof err === "object" && err !== null && "statusCode" in err;
}

export async function sendWebPushNotification(input: {
  subscription: WebPushSubscriptionConfig;
  payload: { title: string; body: string; url: string };
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  allowLocalEndpoint?: boolean;
  limiter?: SlotLimiter;
}): Promise<WebPushSendResult> {
  if (!isValidPushEndpoint(input.subscription.endpoint, input.allowLocalEndpoint ?? false)) {
    return {
      ok: false,
      retryable: false,
      error: "Invalid or blocked push subscription endpoint",
    };
  }

  if (input.limiter) {
    await input.limiter.acquire();
  }

  try {
    await sendNotification(input.subscription, JSON.stringify(input.payload), {
      TTL: 300,
      timeout: REQUEST_TIMEOUT_MS,
      vapidDetails: {
        subject: input.vapidSubject,
        publicKey: input.vapidPublicKey,
        privateKey: input.vapidPrivateKey,
      },
    });
    return { ok: true };
  } catch (err) {
    if (isWebPushHttpError(err) && typeof err.statusCode === "number") {
      const code = err.statusCode;
      if (code === 404 || code === 410) {
        return {
          ok: false,
          retryable: false,
          permanentGone: true,
          error: `Push subscription expired (${String(code)})`,
        };
      }
      if (code === 429) {
        const ra = Number(err.headers?.["retry-after"] ?? "5");
        return {
          ok: false,
          retryable: true,
          retryAfterMs: Number.isFinite(ra) ? Math.max(1_000, ra * 1000) : 5_000,
          error: "Push service rate limited (429)",
        };
      }
      if (code >= 500) {
        return {
          ok: false,
          retryable: true,
          error: `Push service error (${String(code)})`,
        };
      }
      return {
        ok: false,
        retryable: false,
        error: `Push delivery rejected (${String(code)})`,
      };
    }

    const msg = err instanceof Error ? err.message : "Network error";
    return { ok: false, retryable: true, error: `Web Push failed: ${msg}` };
  }
}
