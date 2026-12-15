import "server-only";
import { z } from "zod";
import { BRAND } from "@/config/brand";
import { getServerEnv } from "@/env/server";
import { sendResendEmail } from "@/lib/integrations/resend/client";
import { getProviderSlotLimiter } from "@/lib/net/provider-limiters";
import type { ChannelAdapter, ReminderMessage, SendResult } from "../types";

export const EmailChannelConfigSchema = z.object({
  email: z.email(),
});

export type EmailChannelConfig = z.infer<typeof EmailChannelConfigSchema>;

export const emailAdapter: ChannelAdapter<EmailChannelConfig> = {
  type: "email",
  configSchema: EmailChannelConfigSchema,
  async send(config: EmailChannelConfig, message: ReminderMessage): Promise<SendResult> {
    const env = getServerEnv();
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
      return {
        ok: false,
        retryable: false,
        error: "Email delivery is not configured on this server",
      };
    }
    const limiter = getProviderSlotLimiter("resend", 550);
    const res = await sendResendEmail({
      apiKey: env.RESEND_API_KEY,
      from: env.EMAIL_FROM,
      to: config.email,
      subject: `[${BRAND.name}] ${message.title}`,
      text: message.body,
      apiBase: env.RESEND_API_BASE,
      limiter,
    });
    if (res.ok) return { ok: true };
    return {
      ok: false,
      retryable: res.retryable ?? false,
      retryAfterMs: res.retryAfterMs,
      error: res.error ?? "Email delivery failed",
    };
  },
};
