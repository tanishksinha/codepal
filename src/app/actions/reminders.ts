"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { BRAND } from "@/config/brand";
import { REMINDER_CONFIG, type ChannelType } from "@/config/reminders";
import { getClientEnv } from "@/env/client";
import { getServerEnv } from "@/env/server";
import {
  buildChannelAad,
  encryptSecret,
  isDeliverableAccountEmail,
  maskDiscordWebhookUrl,
  maskEmailAddress,
  maskWebPushHint,
} from "@/lib/crypto/secretbox";
import { getNotificationsKeyring } from "@/lib/crypto/server-keyring";
import {
  getUserNotificationChannels,
  PUBLIC_CHANNEL_COLUMNS,
  reconcileUserContestOutbox,
  reconcileUserDeadlineOutbox,
  type PublicNotificationChannel,
} from "@/lib/db/reminders";
import { isValidDiscordWebhookUrl } from "@/lib/integrations/discord/client";
import { isValidPushEndpoint, WebPushSubscriptionSchema } from "@/lib/integrations/webpush/client";
import { getRedis } from "@/lib/net/redis";
import { dispatchToEncryptedChannel, getChannelAdapter } from "@/lib/notify";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const TEST_RATE_LIMIT_MAX = 5;
const TEST_RATE_LIMIT_WINDOW_SEC = 60;
const TELEGRAM_LINK_TTL_SEC = 600;

const AddDiscordSchema = z.object({
  webhookUrl: z.url(),
});

const AddWebPushSchema = z.object({
  subscription: WebPushSubscriptionSchema,
  deviceLabel: z.string().trim().max(80).optional(),
});

const ChannelIdSchema = z.object({
  channelId: z.uuid(),
});

const ToggleChannelSchema = z.object({
  channelId: z.uuid(),
  enabled: z.boolean(),
});

const TimeOrNullSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();

const UpdatePrefsSchema = z
  .object({
    contestRemindersEnabled: z.boolean(),
    contestMinutesBefore: z
      .array(z.number().int().min(1).max(REMINDER_CONFIG.maxContestOffsetMinutes))
      .max(10),
    deadlineRemindersEnabled: z.boolean().optional(),
    deadlineHoursBefore: z
      .array(z.number().int().min(1).max(REMINDER_CONFIG.maxDeadlineOffsetHours))
      .max(10)
      .optional(),
    dailyNudgeTime: TimeOrNullSchema,
    streakNudgeTime: TimeOrNullSchema.optional(),
    quietStart: TimeOrNullSchema,
    quietEnd: TimeOrNullSchema,
  })
  .refine((v) => (v.quietStart === null) === (v.quietEnd === null), {
    message: "Set both quiet-hours start and end, or leave both empty.",
  });

const ContestReminderSchema = z.object({
  contestId: z.number().int().positive(),
  enabled: z.boolean(),
});

async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  return { supabase, user };
}

async function checkTestSendRateLimit(userId: string): Promise<boolean> {
  try {
    const redis = getRedis();
    const key = `ratelimit:notify-test:${userId}`;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, TEST_RATE_LIMIT_WINDOW_SEC);
    }
    return count <= TEST_RATE_LIMIT_MAX;
  } catch {
    return true;
  }
}

function toPublicChannel(row: {
  id: string;
  type: string;
  hint: string;
  verified_at: string | null;
  enabled: boolean;
  failure_count: number;
  disabled_reason: string | null;
  last_success_at: string | null;
  created_at: string;
}): PublicNotificationChannel {
  return {
    id: row.id,
    type: row.type as ChannelType,
    hint: row.hint,
    verifiedAt: row.verified_at,
    enabled: row.enabled,
    failureCount: row.failure_count,
    disabledReason: row.disabled_reason,
    lastSuccessAt: row.last_success_at,
    createdAt: row.created_at,
  };
}

export async function listMyNotificationChannels(): Promise<
  { ok: true; channels: PublicNotificationChannel[] } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };
  const channels = await getUserNotificationChannels(auth.supabase, auth.user.id);
  return { ok: true, channels };
}

export async function startTelegramLink(): Promise<
  { ok: true; deepLinkUrl: string; expiresInSec: number } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const env = getServerEnv();
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_BOT_USERNAME || !env.TELEGRAM_WEBHOOK_SECRET) {
    return { ok: false, error: "Telegram bot is not configured on this server." };
  }

  try {
    getNotificationsKeyring();
  } catch {
    return { ok: false, error: "Notification encryption key is not configured on this server." };
  }

  const token = crypto.randomBytes(24).toString("base64url");
  const redis = getRedis();
  await redis.set(`tg:link:${token}`, auth.user.id, { ex: TELEGRAM_LINK_TTL_SEC });

  const botUsername = env.TELEGRAM_BOT_USERNAME.replace(/^@+/, "");
  return {
    ok: true,
    deepLinkUrl: `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(token)}`,
    expiresInSec: TELEGRAM_LINK_TTL_SEC,
  };
}

export async function addDiscordChannel(input: {
  webhookUrl: string;
}): Promise<{ ok: true; channel: PublicNotificationChannel } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = AddDiscordSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid Discord webhook URL." };
  }

  const env = getServerEnv();
  const webhookUrl = parsed.data.webhookUrl.trim();
  if (!isValidDiscordWebhookUrl(webhookUrl, env.DISCORD_WEBHOOK_ALLOW_ORIGIN)) {
    return {
      ok: false,
      error: "Only official https://discord.com/api/webhooks/... URLs are accepted.",
    };
  }

  let keyring;
  try {
    keyring = getNotificationsKeyring();
  } catch {
    return { ok: false, error: "Notification encryption key is not configured on this server." };
  }

  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL;
  const adapter = getChannelAdapter("discord");
  const testResult = await adapter.send(
    { webhookUrl },
    {
      title: `${BRAND.name} connected`,
      body: `Test reminder from ${BRAND.name}. Contest reminders will arrive in this channel. (${siteUrl}/settings)`,
      url: `${siteUrl}/settings`,
    },
  );

  if (!testResult.ok) {
    return {
      ok: false,
      error: `Could not verify Discord webhook: ${testResult.error}`,
    };
  }

  const encrypted = encryptSecret(
    { webhookUrl },
    buildChannelAad(auth.user.id, "discord"),
    keyring,
  );
  const hint = maskDiscordWebhookUrl(webhookUrl);
  const nowIso = new Date().toISOString();

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("notification_channels")
    .insert({
      user_id: auth.user.id,
      type: "discord",
      config: { ...encrypted },
      hint,
      verified_at: nowIso,
      enabled: true,
      failure_count: 0,
      disabled_reason: null,
      last_success_at: nowIso,
    })
    .select(PUBLIC_CHANNEL_COLUMNS)
    .single();

  if (error) {
    return { ok: false, error: "Failed to save Discord channel." };
  }

  await Promise.all([
    reconcileUserContestOutbox(auth.user.id),
    reconcileUserDeadlineOutbox(auth.user.id),
  ]);
  revalidatePath("/settings");
  return { ok: true, channel: toPublicChannel(data) };
}

export async function addEmailChannel(): Promise<
  { ok: true; channel: PublicNotificationChannel } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const emailCheck = isDeliverableAccountEmail(auth.user.email);
  if (!emailCheck.ok) {
    return {
      ok: false,
      error:
        emailCheck.reason === "private_noreply"
          ? "Your sign-in account uses a private noreply address. Email reminders only send to your sign-in address."
          : "Your sign-in account has no email address.",
    };
  }
  if (!auth.user.email) {
    return { ok: false, error: "Your sign-in account has no email address." };
  }

  const env = getServerEnv();
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    return { ok: false, error: "Email delivery is not configured on this server." };
  }

  let keyring;
  try {
    keyring = getNotificationsKeyring();
  } catch {
    return { ok: false, error: "Notification encryption key is not configured on this server." };
  }

  const accountEmail = auth.user.email.trim();
  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL;
  const adapter = getChannelAdapter("email");
  const testResult = await adapter.send(
    { email: accountEmail },
    {
      title: "Email reminders enabled",
      body: `Test reminder from ${BRAND.name}. Contest reminders will be sent to this address. Manage preferences: ${siteUrl}/settings`,
      url: `${siteUrl}/settings`,
    },
  );

  if (!testResult.ok) {
    return { ok: false, error: `Could not verify email delivery: ${testResult.error}` };
  }

  const encrypted = encryptSecret(
    { email: accountEmail },
    buildChannelAad(auth.user.id, "email"),
    keyring,
  );
  const hint = maskEmailAddress(accountEmail);
  const nowIso = new Date().toISOString();

  const admin = createSupabaseAdminClient();
  const { data: existing } = await admin
    .from("notification_channels")
    .select("id")
    .eq("user_id", auth.user.id)
    .eq("type", "email")
    .limit(1)
    .maybeSingle();

  const query = existing
    ? admin
        .from("notification_channels")
        .update({
          config: { ...encrypted },
          hint,
          verified_at: nowIso,
          enabled: true,
          failure_count: 0,
          disabled_reason: null,
          last_success_at: nowIso,
        })
        .eq("id", existing.id)
        .eq("user_id", auth.user.id)
        .select(PUBLIC_CHANNEL_COLUMNS)
        .single()
    : admin
        .from("notification_channels")
        .insert({
          user_id: auth.user.id,
          type: "email",
          config: { ...encrypted },
          hint,
          verified_at: nowIso,
          enabled: true,
          failure_count: 0,
          disabled_reason: null,
          last_success_at: nowIso,
        })
        .select(PUBLIC_CHANNEL_COLUMNS)
        .single();

  const { data, error } = await query;
  if (error) {
    return { ok: false, error: "Failed to save email channel." };
  }

  await Promise.all([
    reconcileUserContestOutbox(auth.user.id),
    reconcileUserDeadlineOutbox(auth.user.id),
  ]);
  revalidatePath("/settings");
  return { ok: true, channel: toPublicChannel(data) };
}

export async function addWebPushChannel(input: {
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  deviceLabel?: string;
}): Promise<{ ok: true; channel: PublicNotificationChannel } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = AddWebPushSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid push subscription payload." };
  }

  const serverEnv = getServerEnv();
  const allowLocal = serverEnv.WEBPUSH_ALLOW_LOCAL_ENDPOINT === "true";
  if (!isValidPushEndpoint(parsed.data.subscription.endpoint, allowLocal)) {
    return { ok: false, error: "Push subscription endpoint is not permitted." };
  }

  let keyring;
  try {
    keyring = getNotificationsKeyring();
  } catch {
    return { ok: false, error: "Notification encryption key is not configured on this server." };
  }

  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL;
  const adapter = getChannelAdapter("webpush");
  const testResult = await adapter.send(
    {
      subscription: parsed.data.subscription,
      deviceLabel: parsed.data.deviceLabel,
    },
    {
      title: `${BRAND.name} push enabled`,
      body: `Browser push notifications are active on ${maskWebPushHint(parsed.data.deviceLabel)}.`,
      url: `${siteUrl}/settings`,
    },
  );

  if (!testResult.ok) {
    return { ok: false, error: `Could not verify browser push: ${testResult.error}` };
  }

  const encrypted = encryptSecret(
    {
      subscription: parsed.data.subscription,
      deviceLabel: parsed.data.deviceLabel,
    },
    buildChannelAad(auth.user.id, "webpush"),
    keyring,
  );
  const hint = maskWebPushHint(parsed.data.deviceLabel);
  const nowIso = new Date().toISOString();

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("notification_channels")
    .insert({
      user_id: auth.user.id,
      type: "webpush",
      config: { ...encrypted },
      hint,
      verified_at: nowIso,
      enabled: true,
      failure_count: 0,
      disabled_reason: null,
      last_success_at: nowIso,
    })
    .select(PUBLIC_CHANNEL_COLUMNS)
    .single();

  if (error) {
    return { ok: false, error: "Failed to save browser push channel." };
  }

  await Promise.all([
    reconcileUserContestOutbox(auth.user.id),
    reconcileUserDeadlineOutbox(auth.user.id),
  ]);
  revalidatePath("/settings");
  return { ok: true, channel: toPublicChannel(data) };
}

export async function sendTestNotification(input: {
  channelId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = ChannelIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid channel id." };

  const allowed = await checkTestSendRateLimit(auth.user.id);
  if (!allowed) {
    return { ok: false, error: "Too many test sends. Please wait a minute and try again." };
  }

  const admin = createSupabaseAdminClient();
  const { data: channel } = await admin
    .from("notification_channels")
    .select("id, user_id, type, config, verified_at")
    .eq("id", parsed.data.channelId)
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (!channel) {
    return { ok: false, error: "Channel not found." };
  }

  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL;
  const result = await dispatchToEncryptedChannel({
    userId: auth.user.id,
    channelType: channel.type as ChannelType,
    encryptedConfig: channel.config,
    message: {
      title: `Test reminder from ${BRAND.name}`,
      body: `Test reminder from ${BRAND.name}. If you see this, your ${channel.type} channel is working. (${siteUrl}/settings)`,
      url: `${siteUrl}/settings`,
    },
  });

  if (!result.ok) {
    // Test sends do NOT affect failure_count or go through the outbox.
    return { ok: false, error: result.error };
  }

  const nowIso = new Date().toISOString();
  await admin
    .from("notification_channels")
    .update({
      verified_at: channel.verified_at ?? nowIso,
      last_success_at: nowIso,
    })
    .eq("id", channel.id)
    .eq("user_id", auth.user.id);

  revalidatePath("/settings");
  return { ok: true };
}

export async function sendTestToAllEnabledChannels(): Promise<
  { ok: true; sentCount: number; totalCount: number } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const allowed = await checkTestSendRateLimit(auth.user.id);
  if (!allowed) {
    return { ok: false, error: "Too many test sends. Wait a minute and try again." };
  }

  const admin = createSupabaseAdminClient();
  const { data: channels } = await admin
    .from("notification_channels")
    .select("id, user_id, type, config, verified_at")
    .eq("user_id", auth.user.id)
    .eq("enabled", true)
    .not("verified_at", "is", null);

  if (!channels || channels.length === 0) {
    return { ok: false, error: "No active notification channels configured in Settings." };
  }

  const siteUrl = getClientEnv().NEXT_PUBLIC_SITE_URL;
  let sentCount = 0;

  for (const ch of channels) {
    const res = await dispatchToEncryptedChannel({
      userId: auth.user.id,
      channelType: ch.type as ChannelType,
      encryptedConfig: ch.config,
      message: {
        title: `Test reminder from ${BRAND.name}`,
        body: `Test reminder from ${BRAND.name}. Your ${ch.type} channel is working. (${siteUrl}/settings)`,
        url: `${siteUrl}/settings`,
      },
    });
    if (res.ok) sentCount += 1;
  }

  if (sentCount === 0) {
    return { ok: false, error: "Test delivery failed on all configured channels." };
  }
  return { ok: true, sentCount, totalCount: channels.length };
}

export async function toggleNotificationChannel(input: {
  channelId: string;
  enabled: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = ToggleChannelSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };

  const admin = createSupabaseAdminClient();
  const patch = parsed.data.enabled
    ? { enabled: true, failure_count: 0, disabled_reason: null }
    : { enabled: false };

  const { error } = await admin
    .from("notification_channels")
    .update(patch)
    .eq("id", parsed.data.channelId)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not update channel." };
  }

  if (!parsed.data.enabled) {
    await admin
      .from("notification_outbox")
      .delete()
      .eq("channel_id", parsed.data.channelId)
      .eq("user_id", auth.user.id)
      .eq("status", "pending");
  }

  await Promise.all([
    reconcileUserContestOutbox(auth.user.id),
    reconcileUserDeadlineOutbox(auth.user.id),
  ]);
  revalidatePath("/settings");
  return { ok: true };
}

export async function deleteNotificationChannel(input: {
  channelId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = ChannelIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid channel id." };

  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("notification_channels")
    .delete()
    .eq("id", parsed.data.channelId)
    .eq("user_id", auth.user.id);

  if (error) {
    return { ok: false, error: "Could not remove channel." };
  }

  revalidatePath("/settings");
  return { ok: true };
}

export async function updateNotificationPrefs(input: {
  contestRemindersEnabled: boolean;
  contestMinutesBefore: number[];
  deadlineRemindersEnabled?: boolean;
  deadlineHoursBefore?: number[];
  dailyNudgeTime: string | null;
  streakNudgeTime?: string | null;
  quietStart: string | null;
  quietEnd: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = UpdatePrefsSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? "Invalid notification preferences.";
    return { ok: false, error: firstIssue };
  }

  const uniqueContestOffsets = [...new Set(parsed.data.contestMinutesBefore)].sort((a, b) => b - a);
  const uniqueDeadlineOffsets = parsed.data.deadlineHoursBefore
    ? [...new Set(parsed.data.deadlineHoursBefore)].sort((a, b) => b - a)
    : undefined;

  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("notification_prefs").upsert(
    {
      user_id: auth.user.id,
      contest_reminders_enabled: parsed.data.contestRemindersEnabled,
      contest_minutes_before: uniqueContestOffsets,
      ...(parsed.data.deadlineRemindersEnabled !== undefined
        ? { deadline_reminders_enabled: parsed.data.deadlineRemindersEnabled }
        : {}),
      ...(uniqueDeadlineOffsets !== undefined
        ? { deadline_hours_before: uniqueDeadlineOffsets }
        : {}),
      daily_nudge_time: parsed.data.dailyNudgeTime,
      ...(parsed.data.streakNudgeTime !== undefined
        ? { streak_nudge_time: parsed.data.streakNudgeTime }
        : {}),
      quiet_start: parsed.data.quietStart,
      quiet_end: parsed.data.quietEnd,
    },
    { onConflict: "user_id" },
  );

  if (error) {
    return { ok: false, error: "Could not save notification preferences." };
  }

  await Promise.all([
    reconcileUserContestOutbox(auth.user.id),
    reconcileUserDeadlineOutbox(auth.user.id),
  ]);
  revalidatePath("/settings");
  revalidatePath("/contests");
  revalidatePath("/hackathons");
  return { ok: true };
}

export async function setContestReminder(input: {
  contestId: number;
  enabled: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth) return { ok: false, error: "Not authenticated" };

  const parsed = ContestReminderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid contest reminder toggle." };

  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("contest_reminders").upsert(
    {
      user_id: auth.user.id,
      contest_id: parsed.data.contestId,
      enabled: parsed.data.enabled,
    },
    { onConflict: "user_id,contest_id" },
  );

  if (error) {
    return { ok: false, error: "Could not update contest reminder." };
  }

  await reconcileUserContestOutbox(auth.user.id);
  revalidatePath("/contests");
  return { ok: true };
}
