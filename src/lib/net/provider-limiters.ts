import "server-only";
import { getRedis } from "./redis";
import { RedisSlotStore, SlotLimiter } from "./slot-limiter";

const MAX_RESPONSE_BYTES = 1_048_576; // 1 MB cap (AGENTS.md)

const limiters = new Map<string, SlotLimiter>();

/**
 * Returns a shared Redis-backed SlotLimiter for outbound notification provider calls.
 */
export function getProviderSlotLimiter(provider: string, intervalMs: number): SlotLimiter {
  const existing = limiters.get(provider);
  if (existing) return existing;

  const limiter = new SlotLimiter({
    key: `notify:${provider}`,
    intervalMs,
    maxWaitMs: 10_000,
    store: new RedisSlotStore(getRedis()),
  });
  limiters.set(provider, limiter);
  return limiter;
}

/** Reads a fetch Response body as text with a strict 1 MB ceiling. */
export async function readBoundedText(
  response: Response,
  maxBytes = MAX_RESPONSE_BYTES,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return response.text();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Response exceeded 1 MB size limit");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Checks whether a hostname is a loopback, private, link-local, or internal address. */
export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // IPv4 dotted quad checks
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  // IPv6 ULA / link-local / IPv4-mapped loopback (must be an IPv6 literal containing ':')
  if (
    host.includes(":") &&
    (host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80:") ||
      host.startsWith("::ffff:127.") ||
      host.startsWith("::ffff:10.") ||
      host.startsWith("::ffff:192.168.") ||
      host.startsWith("::ffff:169.254."))
  ) {
    return true;
  }

  return false;
}
