import { type NextRequest, NextResponse } from "next/server";
import { BRAND } from "@/config/brand";
import { reconcileUserContestOutbox, reconcileUserDeadlineOutbox } from "@/lib/db/reminders";
import { getServerEnv } from "@/env/server";
import { buildChannelAad, encryptSecret, maskTelegramHint } from "@/lib/crypto/secretbox";
import { getNotificationsKeyring } from "@/lib/crypto/server-keyring";
import {
  extractTelegramStartToken,
  sendTelegramMessage,
  TelegramUpdateSchema,
  verifyTelegramWebhookSecret,
} from "@/lib/integrations/telegram/client";
import { checkRouteRateLimit } from "@/lib/net/ratelimit";
import { getRedis } from "@/lib/net/redis";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const TELEGRAM_LINK_KEY_PREFIX = "tg:link:";

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const limit = await checkRouteRateLimit(`telegram:webhook:ip:${ip}`);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const env = getServerEnv();
  if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_BOT_TOKEN) {
    return NextResponse.json({ error: "Telegram webhook not configured" }, { status: 503 });
  }

  const secretHeader = request.headers.get("x-telegram-bot-api-secret-token");
  if (!verifyTelegramWebhookSecret(secretHeader, env.TELEGRAM_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = (await request.json()) as unknown;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = TelegramUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const message = parsed.data.message;
  if (!message || message.chat.type !== "private") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const token = extractTelegramStartToken(message.text);
  if (!token) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const redis = getRedis();
  const key = `${TELEGRAM_LINK_KEY_PREFIX}${token}`;
  const userId = await redis.get<string>(key);
  if (!userId || typeof userId !== "string") {
    await sendTelegramMessage({
      botToken: env.TELEGRAM_BOT_TOKEN,
      chatId: String(message.chat.id),
      text: `That ${BRAND.name} link code has expired. Generate a fresh link in Settings.`,
      apiBase: env.TELEGRAM_API_BASE,
    });
    return NextResponse.json({ ok: true, linked: false });
  }

  // Consume one-time token immediately so it cannot be replayed.
  await redis.del(key);

  const keyring = getNotificationsKeyring();
  const username = message.from?.username ?? message.chat.username ?? null;
  const encrypted = encryptSecret(
    { chatId: String(message.chat.id), username },
    buildChannelAad(userId, "telegram"),
    keyring,
  );
  const hint = maskTelegramHint(username);
  const nowIso = new Date().toISOString();

  const admin = createSupabaseAdminClient();
  // Keep one active Telegram channel per user so re-linking updates instead of duplicating.
  const { data: existing } = await admin
    .from("notification_channels")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "telegram")
    .limit(1)
    .maybeSingle();

  if (existing) {
    await admin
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
      .eq("user_id", userId);
  } else {
    await admin.from("notification_channels").insert({
      user_id: userId,
      type: "telegram",
      config: { ...encrypted },
      hint,
      verified_at: nowIso,
      enabled: true,
      failure_count: 0,
      disabled_reason: null,
      last_success_at: nowIso,
    });
  }

  await Promise.all([reconcileUserContestOutbox(userId), reconcileUserDeadlineOutbox(userId)]);

  await sendTelegramMessage({
    botToken: env.TELEGRAM_BOT_TOKEN,
    chatId: String(message.chat.id),
    text: `${BRAND.name} connected! You will receive contest reminders here.`,
    apiBase: env.TELEGRAM_API_BASE,
  });

  return NextResponse.json({ ok: true, linked: true });
}
