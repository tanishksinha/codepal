import "server-only";
import crypto from "node:crypto";
import { z } from "zod";
import type { ChannelType } from "@/config/reminders";

const AES_ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretBoxError";
  }
}

export const CiphertextEnvelopeSchema = z.object({
  v: z.literal(1),
  kid: z.string().min(1).max(32),
  iv: z.string().min(1),
  ct: z.string().min(1),
  tag: z.string().min(1),
});

export type CiphertextEnvelope = z.infer<typeof CiphertextEnvelopeSchema>;

export interface KeySlot {
  kid: string;
  key: Buffer;
}

export interface SecretBoxKeyring {
  primary: KeySlot;
  previous?: KeySlot;
}

export function deriveKeyId(key: Buffer): string {
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 8);
}

export function parseEncryptionKey(base64Key: string): Buffer {
  const trimmed = base64Key.trim();
  if (!trimmed) {
    throw new SecretBoxError("Encryption key is empty");
  }
  const buf = Buffer.from(trimmed, "base64");
  if (buf.length !== KEY_BYTES) {
    throw new SecretBoxError(
      `Encryption key must decode to exactly ${String(KEY_BYTES)} bytes (got ${String(buf.length)})`,
    );
  }
  return buf;
}

export function createKeyring(primaryBase64: string, previousBase64?: string): SecretBoxKeyring {
  const primaryKey = parseEncryptionKey(primaryBase64);
  const primary: KeySlot = { kid: deriveKeyId(primaryKey), key: primaryKey };

  if (previousBase64 && previousBase64.trim().length > 0) {
    const prevKey = parseEncryptionKey(previousBase64);
    return {
      primary,
      previous: { kid: deriveKeyId(prevKey), key: prevKey },
    };
  }
  return { primary };
}

export function buildChannelAad(userId: string, type: ChannelType): string {
  return `${userId}:${type}`;
}

export function encryptSecret(
  plaintextJson: unknown,
  aad: string,
  keyring: SecretBoxKeyring,
): CiphertextEnvelope {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, keyring.primary.key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encoded = Buffer.from(JSON.stringify(plaintextJson), "utf8");
  const ct = Buffer.concat([cipher.update(encoded), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: 1,
    kid: keyring.primary.kid,
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decryptSecret(
  rawEnvelope: unknown,
  aad: string,
  keyring: SecretBoxKeyring,
): unknown {
  const parsed = CiphertextEnvelopeSchema.safeParse(rawEnvelope);
  if (!parsed.success) {
    throw new SecretBoxError("Invalid ciphertext envelope");
  }

  const envelope = parsed.data;
  const slot =
    envelope.kid === keyring.primary.kid
      ? keyring.primary
      : keyring.previous && envelope.kid === keyring.previous.kid
        ? keyring.previous
        : null;

  if (!slot) {
    throw new SecretBoxError(`Unknown encryption key id: ${envelope.kid}`);
  }

  const iv = Buffer.from(envelope.iv, "base64");
  const ct = Buffer.from(envelope.ct, "base64");
  const tag = Buffer.from(envelope.tag, "base64");

  if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
    throw new SecretBoxError("Malformed IV or authentication tag");
  }

  try {
    const decipher = crypto.createDecipheriv(AES_ALGORITHM, slot.key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
    return JSON.parse(plain) as unknown;
  } catch {
    throw new SecretBoxError("Failed to decrypt secret payload");
  }
}

export function maskDiscordWebhookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const token = segments[segments.length - 1] ?? "";
    const tail = token.length >= 4 ? token.slice(-4) : "****";
    return `discord …/${tail}`;
  } catch {
    return "discord webhook";
  }
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "email linked";
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  return `${local.slice(0, 1)}•••@${domain}`;
}

export function maskTelegramHint(username: string | null | undefined): string {
  const clean = username?.replace(/^@+/, "").trim();
  if (!clean) return "Telegram chat linked";
  return `@${clean.slice(0, 48)}`;
}

export function maskWebPushHint(deviceLabel: string | null | undefined): string {
  const clean = deviceLabel?.trim();
  if (!clean) return "Browser push";
  return clean.slice(0, 80);
}

export type AccountEmailCheck = { ok: true } | { ok: false; reason: "missing" | "private_noreply" };

export function isDeliverableAccountEmail(email: string | null | undefined): AccountEmailCheck {
  const clean = email?.trim().toLowerCase() ?? "";
  if (!clean || !clean.includes("@")) {
    return { ok: false, reason: "missing" };
  }
  if (
    clean.endsWith("@users.noreply.github.com") ||
    clean.endsWith("@privaterelay.appleid.com") ||
    clean.endsWith(".local")
  ) {
    return { ok: false, reason: "private_noreply" };
  }
  return { ok: true };
}
