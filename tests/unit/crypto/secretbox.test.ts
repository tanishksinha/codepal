import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildChannelAad,
  createKeyring,
  decryptSecret,
  encryptSecret,
  isDeliverableAccountEmail,
  maskDiscordWebhookUrl,
  maskEmailAddress,
  maskTelegramHint,
  maskWebPushHint,
  SecretBoxError,
} from "@/lib/crypto/secretbox";

function randomKeyBase64(): string {
  return crypto.randomBytes(32).toString("base64");
}

describe("AES-256-GCM secretbox", () => {
  it("encrypts and decrypts round-trip with fresh IVs per call", () => {
    const keyring = createKeyring(randomKeyBase64());
    const aad = buildChannelAad("user-1", "discord");
    const payload = { webhookUrl: "https://discord.com/api/webhooks/123456/secret-token-xyz" };

    const env1 = encryptSecret(payload, aad, keyring);
    const env2 = encryptSecret(payload, aad, keyring);

    expect(env1.v).toBe(1);
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ct).not.toBe(env2.ct);
    expect(JSON.stringify(env1)).not.toContain("secret-token-xyz");

    expect(decryptSecret(env1, aad, keyring)).toEqual(payload);
    expect(decryptSecret(env2, aad, keyring)).toEqual(payload);
  });

  it("rejects tampered ciphertext, auth tag, IV, AAD, or wrong key", () => {
    const key1 = randomKeyBase64();
    const key2 = randomKeyBase64();
    const keyring1 = createKeyring(key1);
    const keyring2 = createKeyring(key2);
    const aad = buildChannelAad("user-1", "telegram");
    const env = encryptSecret({ chatId: "987654321" }, aad, keyring1);

    // Tampered ciphertext
    const badCtBuf = Buffer.from(env.ct, "base64");
    badCtBuf[0] = (badCtBuf[0] ?? 0) ^ 0xff;
    expect(() => decryptSecret({ ...env, ct: badCtBuf.toString("base64") }, aad, keyring1)).toThrow(
      SecretBoxError,
    );

    // Tampered auth tag
    const badTagBuf = Buffer.from(env.tag, "base64");
    badTagBuf[0] = (badTagBuf[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptSecret({ ...env, tag: badTagBuf.toString("base64") }, aad, keyring1),
    ).toThrow(SecretBoxError);

    // Tampered IV
    const badIvBuf = Buffer.from(env.iv, "base64");
    badIvBuf[0] = (badIvBuf[0] ?? 0) ^ 0xff;
    expect(() => decryptSecret({ ...env, iv: badIvBuf.toString("base64") }, aad, keyring1)).toThrow(
      SecretBoxError,
    );

    // Cross-user or cross-type AAD copy attack
    expect(() => decryptSecret(env, buildChannelAad("user-2", "telegram"), keyring1)).toThrow(
      SecretBoxError,
    );
    expect(() => decryptSecret(env, buildChannelAad("user-1", "discord"), keyring1)).toThrow(
      SecretBoxError,
    );

    // Wrong key
    expect(() => decryptSecret(env, aad, keyring2)).toThrow(SecretBoxError);
  });

  it("supports key rotation via previous key", () => {
    const oldKey = randomKeyBase64();
    const newKey = randomKeyBase64();
    const oldRing = createKeyring(oldKey);
    const rotatedRing = createKeyring(newKey, oldKey);
    const aad = buildChannelAad("user-1", "email");

    const oldEnvelope = encryptSecret({ email: "coder@example.com" }, aad, oldRing);
    expect(decryptSecret(oldEnvelope, aad, rotatedRing)).toEqual({ email: "coder@example.com" });

    const newEnvelope = encryptSecret({ email: "coder@example.com" }, aad, rotatedRing);
    expect(newEnvelope.kid).toBe(rotatedRing.primary.kid);
    expect(newEnvelope.kid).not.toBe(oldEnvelope.kid);
    expect(decryptSecret(newEnvelope, aad, rotatedRing)).toEqual({ email: "coder@example.com" });
  });

  it("rejects invalid encryption key lengths", () => {
    const shortKey = crypto.randomBytes(16).toString("base64");
    expect(() => createKeyring(shortKey)).toThrow(SecretBoxError);
  });

  it("masks secrets cleanly without leaking tokens or addresses and validates account emails", () => {
    const webhook =
      "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz";
    const discordHint = maskDiscordWebhookUrl(webhook);
    expect(discordHint).toBe("discord …/WxYz");
    expect(discordHint).not.toContain("AbCdEfGh");

    const emailHint = maskEmailAddress("tanishk.sinha@gmail.com");
    expect(emailHint).toBe("t•••@gmail.com");
    expect(emailHint).not.toContain("tanishk");

    expect(maskTelegramHint("tanishk_dev")).toBe("@tanishk_dev");
    expect(maskTelegramHint(null)).toBe("Telegram chat linked");
    expect(maskWebPushHint("Chrome on Windows")).toBe("Chrome on Windows");

    expect(isDeliverableAccountEmail("dev@example.com")).toEqual({ ok: true });
    expect(isDeliverableAccountEmail(null)).toEqual({ ok: false, reason: "missing" });
    expect(isDeliverableAccountEmail("12345+user@users.noreply.github.com")).toEqual({
      ok: false,
      reason: "private_noreply",
    });
  });
});
