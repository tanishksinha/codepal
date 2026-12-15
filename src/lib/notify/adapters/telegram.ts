import "server-only";
import { z } from "zod";
import { getServerEnv } from "@/env/server";
import { sendTelegramMessage } from "@/lib/integrations/telegram/client";
import { getProviderSlotLimiter } from "@/lib/net/provider-limiters";
import type { ChannelAdapter, ReminderMessage, SendResult } from "../types";

export const TelegramChannelConfigSchema = z.object({
  chatId: z.string().regex(/^-?\d+$/),
  username: z.string().nullable().optional(),
});

export type TelegramChannelConfig = z.infer<typeof TelegramChannelConfigSchema>;

export const telegramAdapter: ChannelAdapter<TelegramChannelConfig> = {
  type: "telegram",
  configSchema: TelegramChannelConfigSchema,
  async send(config: TelegramChannelConfig, message: ReminderMessage): Promise<SendResult> {
    const env = getServerEnv();
    if (!env.TELEGRAM_BOT_TOKEN) {
      return {
        ok: false,
        retryable: false,
        error: "Telegram bot is not configured on this server",
      };
    }
    const limiter = getProviderSlotLimiter("telegram", 100);
    const res = await sendTelegramMessage({
      botToken: env.TELEGRAM_BOT_TOKEN,
      chatId: config.chatId,
      text: message.body,
      apiBase: env.TELEGRAM_API_BASE,
      limiter,
    });
    if (res.ok) return { ok: true };
    return {
      ok: false,
      retryable: res.retryable ?? false,
      retryAfterMs: res.retryAfterMs,
      permanentGone: res.permanentGone,
      error: res.error ?? "Telegram delivery failed",
    };
  },
};
