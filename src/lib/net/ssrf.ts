import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";

export const SSRF_MAX_DECODED_BYTES = 1_048_576; // 1 MB decoded cap
const SSRF_MAX_WIRE_BYTES = 2_097_152; // 2 MB wire safety ceiling
export const SSRF_DEFAULT_TIMEOUT_MS = 5_000;
const SSRF_MAX_REDIRECTS = 5;

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

export class SafeFetchError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 422) {
    super(message);
    this.name = "SafeFetchError";
    this.statusCode = statusCode;
  }
}

export interface DnsRecord {
  address: string;
  family: 4 | 6;
}

export type DnsLookupAllFn = (hostname: string) => Promise<readonly DnsRecord[]>;

async function defaultLookupAll(hostname: string): Promise<readonly DnsRecord[]> {
  const results = await dns.promises.lookup(hostname, { all: true, order: "verbatim" });
  return results
    .filter((r): r is { address: string; family: 4 | 6 } => r.family === 4 || r.family === 6)
    .map((r) => ({ address: r.address, family: r.family }));
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!match) return null;
  const o0 = Number(match[1]);
  const o1 = Number(match[2]);
  const o2 = Number(match[3]);
  const o3 = Number(match[4]);
  if (
    !Number.isInteger(o0) ||
    !Number.isInteger(o1) ||
    !Number.isInteger(o2) ||
    !Number.isInteger(o3) ||
    o0 < 0 ||
    o0 > 255 ||
    o1 < 0 ||
    o1 > 255 ||
    o2 < 0 ||
    o2 > 255 ||
    o3 < 0 ||
    o3 > 255
  ) {
    return null;
  }
  return [o0, o1, o2, o3];
}

function isBlockedIpv4Octets(octets: [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918 private)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918 private)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918 private)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
  return false;
}

function expandIpv6Hextets(raw: string): number[] | null {
  const cleaned =
    raw
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  if (!cleaned.includes(":")) return null;

  // Handle trailing IPv4 dotted quad (e.g., ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1)
  let work = cleaned;
  const lastColon = work.lastIndexOf(":");
  const tail = work.slice(lastColon + 1);
  if (tail.includes(".")) {
    const octets = parseIpv4Octets(tail);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = work.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseGroup = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseGroup(doubleColonParts[0] ?? "");
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseGroup(doubleColonParts[0] ?? "");
  const right = parseGroup(doubleColonParts[1] ?? "");
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6Hextets(h: number[]): boolean {
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const allZeroPrefix6 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (allZeroPrefix6 && h6 === 0 && (h7 === 0 || h7 === 1)) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6) -> check embedded IPv4
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    const embedded: [number, number, number, number] = [
      (h6 >> 8) & 0xff,
      h6 & 0xff,
      (h7 >> 8) & 0xff,
      h7 & 0xff,
    ];
    return isBlockedIpv4Octets(embedded);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix) -> check embedded IPv4
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    const embedded: [number, number, number, number] = [
      (h6 >> 8) & 0xff,
      h6 & 0xff,
      (h7 >> 8) & 0xff,
      h7 & 0xff,
    ];
    return isBlockedIpv4Octets(embedded);
  }

  // 100::/64 (discard-only)
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  // fc00::/7 (Unique Local Addresses: fc00..fdff)
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local: fe80..febf)
  if ((h0 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated site-local)
  if ((h0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((h0 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (Documentation)
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  // 2002::/16 (6to4 embedding IPv4 in h1:h2)
  if (h0 === 0x2002) {
    const embedded: [number, number, number, number] = [
      (h1 >> 8) & 0xff,
      h1 & 0xff,
      (h2 >> 8) & 0xff,
      h2 & 0xff,
    ];
    return isBlockedIpv4Octets(embedded);
  }

  return false;
}

/** Returns true if an IPv4 or IPv6 address is loopback, private, link-local, or otherwise non-global. */
export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, "");
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const octets = parseIpv4Octets(cleaned);
    return !octets || isBlockedIpv4Octets(octets);
  }
  if (ipVersion === 6) {
    const hextets = expandIpv6Hextets(cleaned);
    return !hextets || isBlockedIpv6Hextets(hextets);
  }
  return true;
}

/** Checks whether a hostname is localhost or a reserved local/internal suffix. */
export function isPrivateOrLoopbackHostname(rawHostname: string): boolean {
  const host = rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");

  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }

  if (net.isIP(host) !== 0) {
    return isBlockedIpAddress(host);
  }

  return false;
}

export interface AssertUrlSafeOptions {
  lookupAll?: DnsLookupAllFn;
  /** Test-only exact origin allowlist (never permitted in production or Vercel). */
  allowOrigin?: string;
}

export interface ValidatedTarget {
  url: URL;
  address: string;
  family: 4 | 6;
  port: number;
}

function isAllowedPort(url: URL): boolean {
  if (!url.port) return true; // default 80 for http, 443 for https
  return url.port === "80" || url.port === "443";
}

function effectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" ? 443 : 80;
}

/**
 * Validates that a user-supplied URL is safe to fetch server-side:
 * - http/https only, no credentials, ports 80 and 443 only
 * - blocks localhost, private/loopback/link-local IP literals
 * - resolves DNS and blocks if any returned IP is private/loopback/link-local
 */
export async function assertUrlSafeForFetch(
  rawUrl: string,
  options: AssertUrlSafeOptions = {},
): Promise<ValidatedTarget> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError("Enter a valid http:// or https:// URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfBlockedError("Only http:// and https:// URLs are allowed.");
  }

  if (url.username || url.password) {
    throw new SsrfBlockedError("URLs with embedded credentials are not allowed.");
  }

  const normalizedAllowOrigin = options.allowOrigin?.replace(/\/+$/, "");
  const isExplicitTestOrigin =
    Boolean(normalizedAllowOrigin) && url.origin === normalizedAllowOrigin;

  if (isExplicitTestOrigin) {
    const cleanHost = url.hostname.replace(/^\[|\]$/g, "");
    const ipVer = net.isIP(cleanHost);
    if (ipVer === 4 || ipVer === 6) {
      return { url, address: cleanHost, family: ipVer, port: effectivePort(url) };
    }
    const lookupFn = options.lookupAll ?? defaultLookupAll;
    const records = await lookupFn(cleanHost);
    const first = records[0];
    if (!first) throw new SsrfBlockedError("Could not resolve host.");
    return { url, address: first.address, family: first.family, port: effectivePort(url) };
  }

  if (!isAllowedPort(url)) {
    throw new SsrfBlockedError("Only standard HTTP (80) and HTTPS (443) ports are allowed.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateOrLoopbackHostname(hostname)) {
    throw new SsrfBlockedError("Private, loopback, and local network URLs are blocked.");
  }

  const literalIpVersion = net.isIP(hostname);
  if (literalIpVersion === 4 || literalIpVersion === 6) {
    if (isBlockedIpAddress(hostname)) {
      throw new SsrfBlockedError("Private, loopback, and link-local IP addresses are blocked.");
    }
    return {
      url,
      address: hostname,
      family: literalIpVersion,
      port: effectivePort(url),
    };
  }

  const lookupFn = options.lookupAll ?? defaultLookupAll;
  let records: readonly DnsRecord[];
  try {
    records = await lookupFn(hostname);
  } catch {
    throw new SsrfBlockedError("Could not resolve hostname.");
  }

  if (records.length === 0) {
    throw new SsrfBlockedError("Hostname resolved to no IP addresses.");
  }

  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new SsrfBlockedError(
        "URL resolves to a private, loopback, or link-local address and was blocked.",
      );
    }
  }

  const primary = records[0];
  if (!primary) {
    throw new SsrfBlockedError("Hostname resolved to no IP addresses.");
  }
  return {
    url,
    address: primary.address,
    family: primary.family,
    port: effectivePort(url),
  };
}

export interface SafeServerFetchOptions extends AssertUrlSafeOptions {
  timeoutMs?: number;
  maxDecodedBytes?: number;
  maxRedirects?: number;
}

export interface SafeServerFetchResult {
  finalUrl: string;
  html: string;
}

function isTextHtmlContentType(header: string | undefined): boolean {
  if (!header) return false;
  const mediaType = header.split(";")[0]?.trim().toLowerCase() ?? "";
  return mediaType === "text/html";
}

function readSingleHop(
  target: ValidatedTarget,
  remainingMs: number,
  maxDecodedBytes: number,
): Promise<{ kind: "redirect"; location: string } | { kind: "html"; html: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === "https:";
    const transport = isHttps ? https : http;
    let settled = false;

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      reject(err);
    };

    const finishResolve = (
      val: { kind: "redirect"; location: string } | { kind: "html"; html: string },
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const pathWithQuery = `${target.url.pathname || "/"}${target.url.search}`;

    // Pin DNS lookup directly to the pre-validated IP so DNS rebinding is impossible.
    const pinnedLookup = (
      _host: string,
      opts: dns.LookupOptions,
      cb: (
        err: NodeJS.ErrnoException | null,
        address: string | dns.LookupAddress[],
        family?: number,
      ) => void,
    ) => {
      if (opts.all) {
        cb(null, [{ address: target.address, family: target.family }]);
      } else {
        cb(null, target.address, target.family);
      }
    };

    const requestOptions: https.RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.url.hostname,
      port: target.port,
      path: pathWithQuery,
      method: "GET",
      lookup: pinnedLookup,
      ...(isHttps ? { servername: target.url.hostname } : {}),
      // Strict header allowlist: never send Cookie or Authorization headers.
      headers: {
        Host: target.url.host,
        "User-Agent": "CockpitLinkPreview/1.0 (+https://cockpit.local)",
        Accept: "text/html;q=1.0",
        "Accept-Encoding": "gzip, deflate, br",
        "Accept-Language": "en-US,en;q=0.5",
      },
    };

    const req = transport.request(requestOptions, (res) => {
      const status = res.statusCode ?? 0;

      if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
        res.resume();
        const location = res.headers.location;
        if (!location) {
          finishReject(new SafeFetchError("Redirect response missing Location header.", 422));
          return;
        }
        finishResolve({ kind: "redirect", location });
        return;
      }

      if (status < 200 || status >= 300) {
        res.resume();
        finishReject(new SafeFetchError(`Remote page returned HTTP ${String(status)}.`, 422));
        return;
      }

      const contentTypeHeader = res.headers["content-type"];
      if (!isTextHtmlContentType(contentTypeHeader)) {
        res.resume();
        finishReject(new SafeFetchError("Target URL did not return text/html content.", 422));
        return;
      }

      const rawEncoding = (res.headers["content-encoding"] ?? "").toLowerCase().trim();
      let decodedStream: Readable = res;

      let wireBytes = 0;
      res.on("data", (chunk: Buffer) => {
        wireBytes += chunk.byteLength;
        if (wireBytes > SSRF_MAX_WIRE_BYTES) {
          res.destroy();
          finishReject(new SafeFetchError("Response exceeded 1 MB size limit.", 422));
        }
      });

      if (rawEncoding === "gzip" || rawEncoding === "x-gzip") {
        const gunzip = zlib.createGunzip();
        res.pipe(gunzip);
        decodedStream = gunzip;
      } else if (rawEncoding === "deflate") {
        const inflate = zlib.createInflate();
        res.pipe(inflate);
        decodedStream = inflate;
      } else if (rawEncoding === "br") {
        const brotli = zlib.createBrotliDecompress();
        res.pipe(brotli);
        decodedStream = brotli;
      } else if (rawEncoding && rawEncoding !== "identity") {
        res.resume();
        finishReject(new SafeFetchError("Unsupported content encoding.", 422));
        return;
      }

      const chunks: Buffer[] = [];
      let decodedBytes = 0;

      decodedStream.on("data", (chunk: Buffer) => {
        decodedBytes += chunk.byteLength;
        if (decodedBytes > maxDecodedBytes) {
          res.destroy();
          decodedStream.destroy();
          finishReject(new SafeFetchError("Response exceeded 1 MB decoded size limit.", 422));
          return;
        }
        chunks.push(chunk);
      });

      decodedStream.on("error", () => {
        finishReject(new SafeFetchError("Failed to decode remote HTML response.", 422));
      });

      decodedStream.on("end", () => {
        finishResolve({ kind: "html", html: Buffer.concat(chunks).toString("utf8") });
      });
    });

    req.on("error", (err) => {
      finishReject(new SafeFetchError(`Failed to fetch URL: ${err.message}`, 422));
    });

    const timer = setTimeout(
      () => {
        finishReject(new SafeFetchError("Request timed out after 5 seconds.", 504));
      },
      Math.max(50, remainingMs),
    );

    req.end();
  });
}

/**
 * Fetches an external HTML page with full SSRF defense:
 * - validates every URL & redirect hop against private/loopback/link-local IPs & DNS
 * - allows only ports 80 and 443, sends no cookies/auth headers, accepts only text/html
 * - enforces a 5-second total deadline and a 1 MB decoded-byte cap
 */
export async function safeServerFetch(
  rawUrl: string,
  options: SafeServerFetchOptions = {},
): Promise<SafeServerFetchResult> {
  const timeoutMs = options.timeoutMs ?? SSRF_DEFAULT_TIMEOUT_MS;
  const maxDecodedBytes = options.maxDecodedBytes ?? SSRF_MAX_DECODED_BYTES;
  const maxRedirects = options.maxRedirects ?? SSRF_MAX_REDIRECTS;
  const deadlineMs = Date.now() + timeoutMs;

  let currentUrl = rawUrl.trim();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      throw new SafeFetchError("Request timed out after 5 seconds.", 504);
    }

    const target = await assertUrlSafeForFetch(currentUrl, {
      lookupAll: options.lookupAll,
      allowOrigin: options.allowOrigin,
    });

    const hopResult = await readSingleHop(target, deadlineMs - Date.now(), maxDecodedBytes);
    if (hopResult.kind === "html") {
      return {
        finalUrl: target.url.toString(),
        html: hopResult.html,
      };
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(hopResult.location, target.url);
    } catch {
      throw new SsrfBlockedError("Invalid redirect target URL.");
    }
    currentUrl = nextUrl.toString();
  }

  throw new SafeFetchError("Too many redirects.", 422);
}
