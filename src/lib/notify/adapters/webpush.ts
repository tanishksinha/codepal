import "server-only";
import { z } from "zod";
import { getClientEnv } from "@/env/client";
import { getServerEnv } from "@/env/server";
import {
  sendWebPushNotification,
  WebPushSubscriptionSchema,
} from "@/lib/integrations/webpush/client";
import { getProviderSlotLimiter } from "@/lib/net/provider-limiters";
import type { ChannelAdapter, ReminderMessage, SendResult } from "../types";

export const WebPushChannelConfigSchema = z.object({
  subscription: WebPushSubscriptionSchema,
  deviceLabel: z.string().max(80).optional(),
});

export type WebPushChannelConfig = z.infer<typeof WebPushChannelConfigSchema>;

export const webPushAdapter: ChannelAdapter<WebPushChannelConfig> = {
  type: "webpush",
  configSchema: WebPushChannelConfigSchema,
  async send(config: WebPushChannelConfig, message: ReminderMessage): Promise<SendResult> {
    const clientEnv = getClientEnv();
    const serverEnv = getServerEnv();
    if (
      !clientEnv.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
      !serverEnv.VAPID_PRIVATE_KEY ||
      !serverEnv.VAPID_SUBJECT
    ) {
      return { ok: false, retryable: false, error: "Web Push VAPID keys are not configured" };
    }
    const limiter = getProviderSlotLimiter("webpush", 100);
    const res = await sendWebPushNotification({
      subscription: config.subscription,
      payload: message,
      vapidPublicKey: clientEnv.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
      vapidPrivateKey: serverEnv.VAPID_PRIVATE_KEY,
      vapidSubject: serverEnv.VAPID_SUBJECT,
      allowLocalEndpoint: serverEnv.WEBPUSH_ALLOW_LOCAL_ENDPOINT === "true",
      limiter,
    });
    if (res.ok) return { ok: true };
    return {
      ok: false,
      retryable: res.retryable ?? false,
      retryAfterMs: res.retryAfterMs,
      permanentGone: res.permanentGone,
      error: res.error ?? "Web Push delivery failed",
    };
  },
};
