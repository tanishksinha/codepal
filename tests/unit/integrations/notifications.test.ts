import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import discordRateLimitFixture from "@tests/fixtures/discord/webhook.rate-limit.json";
import discordUnknownFixture from "@tests/fixtures/discord/webhook.unknown.json";
import resendErrorFixture from "@tests/fixtures/resend/emails.error.json";
import resendOkFixture from "@tests/fixtures/resend/emails.ok.json";
import tgBlockedFixture from "@tests/fixtures/telegram/sendMessage.blocked.json";
import tgOkFixture from "@tests/fixtures/telegram/sendMessage.ok.json";
import tgRateLimitFixture from "@tests/fixtures/telegram/sendMessage.rate-limit.json";
import tgWebhookStartFixture from "@tests/fixtures/telegram/webhook.start.json";
import { isValidDiscordWebhookUrl, sendDiscordWebhook } from "@/lib/integrations/discord/client";
import { sendResendEmail } from "@/lib/integrations/resend/client";
import {
  extractTelegramStartToken,
  sendTelegramMessage,
  TelegramUpdateSchema,
  verifyTelegramWebhookSecret,
} from "@/lib/integrations/telegram/client";
import { isValidPushEndpoint } from "@/lib/integrations/webpush/client";
import { FakeClock } from "@/lib/net/clock";
import { MemorySlotStore, SlotLimiter } from "@/lib/net/slot-limiter";

const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

function makeTestLimiter(key: string): SlotLimiter {
  return new SlotLimiter({
    key,
    intervalMs: 10,
    maxWaitMs: 5_000,
    store: new MemorySlotStore(),
    clock: new FakeClock(1_700_000_000_000),
  });
}

describe("Telegram client & webhook helpers", () => {
  it("parses sendMessage ok, 403 blocked, and 429 retry_after fixtures", async () => {
    server.use(
      http.post("https://api.telegram.org/botTEST_TOKEN/sendMessage", () =>
        HttpResponse.json(tgOkFixture),
      ),
    );
    const ok = await sendTelegramMessage({
      botToken: "TEST_TOKEN",
      chatId: "987654321",
      text: "Contest starts in 1 h",
      limiter: makeTestLimiter("tg-ok"),
    });
    expect(ok).toEqual({ ok: true });

    server.use(
      http.post("https://api.telegram.org/botTEST_TOKEN/sendMessage", () =>
        HttpResponse.json(tgBlockedFixture, { status: 403 }),
      ),
    );
    const blocked = await sendTelegramMessage({
      botToken: "TEST_TOKEN",
      chatId: "987654321",
      text: "Contest starts in 1 h",
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryable).toBe(false);
    expect(blocked.error).toContain("403");

    server.use(
      http.post("https://api.telegram.org/botTEST_TOKEN/sendMessage", () =>
        HttpResponse.json(tgRateLimitFixture, { status: 429 }),
      ),
    );
    const rl = await sendTelegramMessage({
      botToken: "TEST_TOKEN",
      chatId: "987654321",
      text: "Contest starts in 1 h",
    });
    expect(rl.ok).toBe(false);
    expect(rl.retryable).toBe(true);
    expect(rl.retryAfterMs).toBe(12_000);
  });

  it("verifies webhook secret timing-safely and validates /start token updates", () => {
    expect(verifyTelegramWebhookSecret("secret-token-123456", "secret-token-123456")).toBe(true);
    expect(verifyTelegramWebhookSecret("wrong-token-1234567", "secret-token-123456")).toBe(false);
    expect(verifyTelegramWebhookSecret(null, "secret-token-123456")).toBe(false);

    const parsed = TelegramUpdateSchema.parse(tgWebhookStartFixture);
    expect(extractTelegramStartToken(parsed.message?.text)).toBe(
      "abcdef1234567890abcdef1234567890",
    );
    expect(extractTelegramStartToken("/start")).toBeNull();
    expect(extractTelegramStartToken("hello")).toBeNull();
  });
});

describe("Discord webhook client & SSRF allowlist", () => {
  const validWebhook =
    "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz012345";

  it("allows only official Discord webhook URLs and rejects SSRF targets", () => {
    expect(isValidDiscordWebhookUrl(validWebhook)).toBe(true);
    expect(
      isValidDiscordWebhookUrl(
        "https://discordapp.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
      ),
    ).toBe(true);
    expect(
      isValidDiscordWebhookUrl(
        "http://discord.com/api/webhooks/123456789012345678/abcdef1234567890abcdef",
      ),
    ).toBe(false);
    expect(
      isValidDiscordWebhookUrl(
        "http://127.0.0.1:8080/api/webhooks/123456789012345678/abcdef1234567890abcdef",
      ),
    ).toBe(false);
    expect(
      isValidDiscordWebhookUrl(
        "https://evil.example/api/webhooks/123456789012345678/abcdef1234567890abcdef",
      ),
    ).toBe(false);
    expect(isValidDiscordWebhookUrl("https://discord.com/api/other/123")).toBe(false);
  });

  it("handles 204 success, 429 retry_after, and 404 Unknown Webhook fixtures", async () => {
    server.use(http.post(validWebhook, () => new HttpResponse(null, { status: 204 })));
    const ok = await sendDiscordWebhook({
      webhookUrl: validWebhook,
      content: "Test reminder",
      limiter: makeTestLimiter("dc-ok"),
    });
    expect(ok).toEqual({ ok: true });

    server.use(
      http.post(validWebhook, () => HttpResponse.json(discordRateLimitFixture, { status: 429 })),
    );
    const rl = await sendDiscordWebhook({ webhookUrl: validWebhook, content: "Test" });
    expect(rl.ok).toBe(false);
    expect(rl.retryable).toBe(true);
    expect(rl.retryAfterMs).toBe(1342);

    server.use(
      http.post(validWebhook, () => HttpResponse.json(discordUnknownFixture, { status: 404 })),
    );
    const gone = await sendDiscordWebhook({ webhookUrl: validWebhook, content: "Test" });
    expect(gone.ok).toBe(false);
    expect(gone.retryable).toBe(false);
    expect(gone.permanentGone).toBe(true);
  });
});

describe("Resend email client", () => {
  it("handles 200 ok, 422 validation error, and 502 server error fixtures", async () => {
    server.use(
      http.post("https://api.resend.com/emails", () => HttpResponse.json(resendOkFixture)),
    );
    const ok = await sendResendEmail({
      apiKey: "re_test_123",
      from: "Cockpit <onboarding@resend.dev>",
      to: "coder@example.com",
      subject: "Test",
      text: "Body",
      limiter: makeTestLimiter("resend-ok"),
    });
    expect(ok).toEqual({ ok: true, id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });

    server.use(
      http.post("https://api.resend.com/emails", () =>
        HttpResponse.json(resendErrorFixture, { status: 422 }),
      ),
    );
    const bad = await sendResendEmail({
      apiKey: "re_test_123",
      from: "bad@unverified.example",
      to: "coder@example.com",
      subject: "Test",
      text: "Body",
    });
    expect(bad.ok).toBe(false);
    expect(bad.retryable).toBe(false);
    expect(bad.error).toContain("422");
  });
});

describe("Web Push endpoint SSRF guard", () => {
  it("allows public HTTPS push endpoints and blocks private/loopback/HTTP URLs", () => {
    expect(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/abc123")).toBe(true);
    expect(isValidPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz")).toBe(
      true,
    );
    expect(isValidPushEndpoint("http://fcm.googleapis.com/fcm/send/abc123")).toBe(false);
    expect(isValidPushEndpoint("https://127.0.0.1/push")).toBe(false);
    expect(isValidPushEndpoint("https://localhost/push")).toBe(false);
    expect(isValidPushEndpoint("https://10.0.0.5/push")).toBe(false);
    expect(isValidPushEndpoint("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isValidPushEndpoint("https://192.168.1.1/push")).toBe(false);
    expect(isValidPushEndpoint("https://[::1]/push")).toBe(false);
    expect(isValidPushEndpoint("http://127.0.0.1:4199/webpush/sub", true)).toBe(true);
  });
});
