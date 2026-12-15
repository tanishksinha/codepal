import "server-only";
import type { ChannelType } from "@/config/reminders";
import { getClientEnv } from "@/env/client";
import { getServerEnv } from "@/env/server";
import { buildChannelAad, decryptSecret } from "@/lib/crypto/secretbox";
import { getNotificationsKeyring, hasNotificationsKeyring } from "@/lib/crypto/server-keyring";
import { discordAdapter } from "./adapters/discord";
import { emailAdapter } from "./adapters/email";
import { telegramAdapter } from "./adapters/telegram";
import { webPushAdapter } from "./adapters/webpush";
import type { ChannelAdapter, ChannelAvailability, ReminderMessage, SendResult } from "./types";

export type { ChannelAdapter, ChannelAvailability, ReminderMessage, SendResult } from "./types";

const ADAPTERS: Record<ChannelType, ChannelAdapter> = {
  telegram: telegramAdapter as ChannelAdapter,
  discord: discordAdapter as ChannelAdapter,
  email: emailAdapter as ChannelAdapter,
  webpush: webPushAdapter as ChannelAdapter,
};

export function getChannelAdapter(type: ChannelType): ChannelAdapter {
  return ADAPTERS[type];
}

export function getChannelAvailability(): ChannelAvailability {
  const clientEnv = getClientEnv();
  const serverEnv = getServerEnv();
  const encryptionConfigured = hasNotificationsKeyring();

  return {
    encryptionConfigured,
    telegram: Boolean(
      encryptionConfigured &&
      serverEnv.TELEGRAM_BOT_TOKEN &&
      serverEnv.TELEGRAM_BOT_USERNAME &&
      serverEnv.TELEGRAM_WEBHOOK_SECRET,
    ),
    discord: encryptionConfigured,
    email: Boolean(encryptionConfigured && serverEnv.RESEND_API_KEY && serverEnv.EMAIL_FROM),
    webpush: Boolean(
      encryptionConfigured &&
      clientEnv.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
      serverEnv.VAPID_PRIVATE_KEY &&
      serverEnv.VAPID_SUBJECT,
    ),
    telegramBotUsername: serverEnv.TELEGRAM_BOT_USERNAME?.replace(/^@+/, "") ?? null,
    vapidPublicKey: clientEnv.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null,
  };
}

export async function dispatchToEncryptedChannel(input: {
  userId: string;
  channelType: ChannelType;
  encryptedConfig: unknown;
  message: ReminderMessage;
}): Promise<SendResult> {
  const adapter = getChannelAdapter(input.channelType);
  let decrypted: unknown;
  try {
    const keyring = getNotificationsKeyring();
    const aad = buildChannelAad(input.userId, input.channelType);
    decrypted = decryptSecret(input.encryptedConfig, aad, keyring);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not decrypt channel configuration";
    return { ok: false, retryable: false, error: msg };
  }

  const parsed = adapter.configSchema.safeParse(decrypted);
  if (!parsed.success) {
    return {
      ok: false,
      retryable: false,
      error: "Decrypted channel configuration failed validation",
    };
  }

  return adapter.send(parsed.data, input.message);
}
