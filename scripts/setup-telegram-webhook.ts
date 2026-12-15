import { setTelegramWebhook } from "../src/lib/integrations/telegram/client";

async function main() {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const apiBase = process.env.TELEGRAM_API_BASE;

  if (!botToken || !secretToken || !siteUrl) {
    process.stderr.write(
      "Missing TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, or NEXT_PUBLIC_SITE_URL.\n",
    );
    process.exit(1);
  }

  const webhookUrl = `${siteUrl.replace(/\/+$/, "")}/api/telegram/webhook`;
  const result = await setTelegramWebhook({ botToken, webhookUrl, secretToken, apiBase });
  if (!result.ok) {
    process.stderr.write(`Failed to set Telegram webhook: ${result.description ?? "unknown"}\n`);
    process.exit(1);
  }
  process.stdout.write(`Telegram webhook registered: ${webhookUrl}\n`);
}

void main();
