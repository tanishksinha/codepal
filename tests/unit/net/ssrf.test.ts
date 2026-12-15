import http from "node:http";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertUrlSafeForFetch,
  isBlockedIpAddress,
  isPrivateOrLoopbackHostname,
  safeServerFetch,
  SsrfBlockedError,
} from "@/lib/net/ssrf";

describe("SSRF guard (src/lib/net/ssrf)", () => {
  describe("IP and hostname classification", () => {
    it("blocks loopback, RFC1918 private, link-local/metadata, CGNAT, multicast, and reserved IPv4 addresses", () => {
      const blocked = [
        "127.0.0.1",
        "127.0.0.2",
        "127.255.255.254",
        "10.0.0.1",
        "10.123.45.67",
        "169.254.169.254",
        "169.254.0.1",
        "172.16.0.1",
        "172.31.255.254",
        "192.168.0.1",
        "192.168.1.254",
        "100.64.0.1",
        "100.127.255.254",
        "0.0.0.0",
        "0.1.2.3",
        "192.0.2.1",
        "198.18.0.1",
        "224.0.0.1",
        "240.0.0.1",
        "255.255.255.255",
      ];
      for (const ip of blocked) {
        expect(isBlockedIpAddress(ip), `expected ${ip} to be blocked`).toBe(true);
      }
    });

    it("blocks loopback, ULA, link-local, multicast, NAT64, and IPv4-mapped IPv6 addresses", () => {
      const blocked = [
        "::",
        "::1",
        "0:0:0:0:0:0:0:1",
        "fc00::1",
        "fd12:3456:789a::1",
        "fe80::1",
        "febf::1",
        "ff02::1",
        "2001:db8::1",
        "::ffff:127.0.0.1",
        "::ffff:10.0.0.1",
        "::ffff:169.254.169.254",
        "::ffff:192.168.1.1",
        "::ffff:7f00:1",
        "::ffff:a9fe:a9fe",
        "64:ff9b::10.0.0.1",
        "64:ff9b::7f00:1",
      ];
      for (const ip of blocked) {
        expect(isBlockedIpAddress(ip), `expected ${ip} to be blocked`).toBe(true);
      }
    });

    it("allows public IPv4 and IPv6 addresses", () => {
      const allowed = [
        "1.1.1.1",
        "8.8.8.8",
        "93.184.216.34",
        "172.15.0.1",
        "172.32.0.1",
        "100.63.255.255",
        "100.128.0.1",
        "2606:2800:220:1:248:1893:25c8:1946",
        "2001:4860:4860::8888",
      ];
      for (const ip of allowed) {
        expect(isBlockedIpAddress(ip), `expected ${ip} to be allowed`).toBe(false);
      }
    });

    it("blocks localhost and internal hostnames", () => {
      expect(isPrivateOrLoopbackHostname("localhost")).toBe(true);
      expect(isPrivateOrLoopbackHostname("LOCALHOST.")).toBe(true);
      expect(isPrivateOrLoopbackHostname("api.localhost")).toBe(true);
      expect(isPrivateOrLoopbackHostname("printer.local")).toBe(true);
      expect(isPrivateOrLoopbackHostname("metadata.google.internal")).toBe(true);
      expect(isPrivateOrLoopbackHostname("router.home.arpa")).toBe(true);
      expect(isPrivateOrLoopbackHostname("unstop.com")).toBe(false);
    });
  });

  describe("assertUrlSafeForFetch", () => {
    const publicLookup = () => Promise.resolve([{ address: "93.184.216.34", family: 4 as const }]);

    it("rejects 127.0.0.1, 10.x, 169.254.x, localhost, and integer/hex IPv4 literals", async () => {
      const urls = [
        "http://127.0.0.1/",
        "https://127.0.0.1/path",
        "http://10.0.0.1/",
        "http://10.20.30.40/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://169.254.1.2/",
        "http://localhost/",
        "http://sub.localhost/",
        "http://[::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://2130706433/", // decimal 127.0.0.1
        "http://0x7f000001/", // hex 127.0.0.1
        "http://0177.0.0.1/", // octal 127.0.0.1
      ];

      for (const url of urls) {
        await expect(
          assertUrlSafeForFetch(url, { lookupAll: publicLookup }),
          `expected ${url} to be rejected`,
        ).rejects.toThrow(SsrfBlockedError);
      }
    });

    it("rejects DNS names that resolve to private or loopback addresses (including mixed records)", async () => {
      const cases = [
        [{ address: "127.0.0.1", family: 4 as const }],
        [{ address: "10.0.1.5", family: 4 as const }],
        [{ address: "169.254.169.254", family: 4 as const }],
        [{ address: "::1", family: 6 as const }],
        [
          { address: "93.184.216.34", family: 4 as const },
          { address: "10.0.0.2", family: 4 as const },
        ],
      ];

      for (const records of cases) {
        await expect(
          assertUrlSafeForFetch("https://rebind.attacker.example/event", {
            lookupAll: () => Promise.resolve(records),
          }),
        ).rejects.toThrow(SsrfBlockedError);
      }
    });

    it("rejects non-HTTP(S) schemes, URL credentials, and ports other than 80 and 443", async () => {
      const badUrls = [
        "file:///etc/passwd",
        "ftp://example.com/file",
        "javascript:alert(1)",
        "https://user:pass@example.com/hack",
        "http://example.com:8080/hack",
        "https://example.com:8443/hack",
        "http://example.com:22/",
        "http://example.com:5432/",
      ];

      for (const url of badUrls) {
        await expect(
          assertUrlSafeForFetch(url, { lookupAll: publicLookup }),
          `expected ${url} to be rejected`,
        ).rejects.toThrow(SsrfBlockedError);
      }
    });

    it("allows public http(:80) and https(:443) URLs", async () => {
      const res1 = await assertUrlSafeForFetch("https://unstop.com/hackathons/test", {
        lookupAll: publicLookup,
      });
      expect(res1.address).toBe("93.184.216.34");
      expect(res1.url.port).toBe("");

      const res2 = await assertUrlSafeForFetch("http://example.com:80/hack", {
        lookupAll: publicLookup,
      });
      expect(res2.address).toBe("93.184.216.34");

      const res3 = await assertUrlSafeForFetch("https://example.com:443/hack", {
        lookupAll: publicLookup,
      });
      expect(res3.address).toBe("93.184.216.34");
    });
  });

  describe("safeServerFetch runtime guarantees", () => {
    let server: http.Server;
    let baseOrigin = "";
    let lastReceivedHeaders: http.IncomingHttpHeaders = {};

    beforeAll(async () => {
      server = http.createServer((req, res) => {
        lastReceivedHeaders = req.headers;

        if (req.url === "/ok") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<html><head><title>Safe Page</title></head><body>Hi</body></html>");
          return;
        }
        if (req.url === "/json") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.url === "/gzip-ok") {
          const body = zlib.gzipSync(
            Buffer.from("<html><head><title>Gzipped OK</title></head></html>"),
          );
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Encoding": "gzip",
          });
          res.end(body);
          return;
        }
        if (req.url === "/gzip-bomb") {
          // Small compressed payload (~2 KB) that expands to 1.2 MB decoded (> 1 MB cap)
          const bigHtml = `<html><head><title>Bomb</title></head><body>${"A".repeat(1_200_000)}</body></html>`;
          const compressed = zlib.gzipSync(Buffer.from(bigHtml));
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Encoding": "gzip",
          });
          res.end(compressed);
          return;
        }
        if (req.url === "/redirect-private") {
          res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
          res.end();
          return;
        }
        if (req.url === "/redirect-ok") {
          res.writeHead(302, { Location: "/ok" });
          res.end();
          return;
        }
        if (req.url === "/slow") {
          setTimeout(() => {
            res.writeHead(200, { "Content-Type": "text/html" });
            res.end("<html><head><title>Too Slow</title></head></html>");
          }, 500);
          return;
        }
        res.writeHead(404, { "Content-Type": "text/html" });
        res.end("Not found");
      });

      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          resolve();
        });
      });
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Failed to bind test server");
      baseOrigin = `http://127.0.0.1:${String(addr.port)}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    });

    it("fetches valid text/html without sending Cookie or Authorization headers", async () => {
      const result = await safeServerFetch(`${baseOrigin}/ok`, { allowOrigin: baseOrigin });
      expect(result.html).toContain("Safe Page");
      expect(result.finalUrl).toBe(`${baseOrigin}/ok`);
      expect(lastReceivedHeaders.cookie).toBeUndefined();
      expect(lastReceivedHeaders.authorization).toBeUndefined();
    });

    it("accepts gzipped text/html and rejects decoded bodies exceeding 1 MB", async () => {
      const ok = await safeServerFetch(`${baseOrigin}/gzip-ok`, { allowOrigin: baseOrigin });
      expect(ok.html).toContain("Gzipped OK");

      await expect(
        safeServerFetch(`${baseOrigin}/gzip-bomb`, { allowOrigin: baseOrigin }),
      ).rejects.toThrow(/1 MB|size limit/i);
    });

    it("rejects non-text/html content types", async () => {
      await expect(
        safeServerFetch(`${baseOrigin}/json`, { allowOrigin: baseOrigin }),
      ).rejects.toThrow(/text\/html/i);
    });

    it("follows safe redirects and blocks redirects to private/metadata IPs", async () => {
      const ok = await safeServerFetch(`${baseOrigin}/redirect-ok`, { allowOrigin: baseOrigin });
      expect(ok.finalUrl).toBe(`${baseOrigin}/ok`);

      await expect(
        safeServerFetch(`${baseOrigin}/redirect-private`, { allowOrigin: baseOrigin }),
      ).rejects.toThrow(SsrfBlockedError);
    });

    it("enforces the timeout ceiling", async () => {
      await expect(
        safeServerFetch(`${baseOrigin}/slow`, { allowOrigin: baseOrigin, timeoutMs: 120 }),
      ).rejects.toThrow(/timed out|abort/i);
    });
  });
});
