import type { z } from "zod";
import type { ChannelType } from "@/config/reminders";

export interface ReminderMessage {
  title: string;
  body: string;
  url: string;
}

export type SendResult =
  | { ok: true }
  | {
      ok: false;
      retryable: boolean;
      error: string;
      retryAfterMs?: number;
      permanentGone?: boolean;
    };

export interface ChannelAdapter<C = unknown> {
  readonly type: ChannelType;
  readonly configSchema: z.ZodType<C>;
  send(config: C, message: ReminderMessage): Promise<SendResult>;
}

export interface ChannelAvailability {
  encryptionConfigured: boolean;
  telegram: boolean;
  discord: boolean;
  email: boolean;
  webpush: boolean;
  telegramBotUsername: string | null;
  vapidPublicKey: string | null;
}
