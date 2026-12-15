import "server-only";
import { z } from "zod";
import { getServerEnv } from "@/env/server";
import { sendDiscordWebhook } from "@/lib/integrations/discord/client";
import { getProviderSlotLimiter } from "@/lib/net/provider-limiters";
import type { ChannelAdapter, ReminderMessage, SendResult } from "../types";

export const DiscordChannelConfigSchema = z.object({
  webhookUrl: z.url(),
});

export type DiscordChannelConfig = z.infer<typeof DiscordChannelConfigSchema>;

export const discordAdapter: ChannelAdapter<DiscordChannelConfig> = {
  type: "discord",
  configSchema: DiscordChannelConfigSchema,
  async send(config: DiscordChannelConfig, message: ReminderMessage): Promise<SendResult> {
    const env = getServerEnv();
    const limiter = getProviderSlotLimiter("discord", 250);
    const res = await sendDiscordWebhook({
      webhookUrl: config.webhookUrl,
      content: message.body,
      extraAllowedOrigin: env.DISCORD_WEBHOOK_ALLOW_ORIGIN,
      limiter,
    });
    if (res.ok) return { ok: true };
    return {
      ok: false,
      retryable: res.retryable ?? false,
      retryAfterMs: res.retryAfterMs,
      permanentGone: res.permanentGone,
      error: res.error ?? "Discord delivery failed",
    };
  },
};
