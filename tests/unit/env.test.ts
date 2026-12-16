import { describe, expect, it } from "vitest";
import { parseClientEnv } from "@/env/client";
import { parseServerEnv } from "@/env/server";

describe("env validation", () => {
  describe("parseClientEnv", () => {
    it("accepts valid public Supabase and site URLs", () => {
      const result = parseClientEnv({
        NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key_123",
      });

      expect(result).toEqual({
        NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key_123",
      });
    });

    it("strips a trailing slash on NEXT_PUBLIC_SITE_URL", () => {
      const result = parseClientEnv({
        NEXT_PUBLIC_SITE_URL: "https://cockpit.example.com/",
        NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_live_key",
      });

      expect(result.NEXT_PUBLIC_SITE_URL).toBe("https://cockpit.example.com");
    });

    it("rejects missing or non-URL values with a clear error", () => {
      expect(() =>
        parseClientEnv({
          NEXT_PUBLIC_SITE_URL: "not-a-url",
          NEXT_PUBLIC_SUPABASE_URL: "",
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
        }),
      ).toThrow(/Invalid client environment variables/);
    });
  });

  describe("parseServerEnv", () => {
    it("accepts valid Upstash Redis credentials", () => {
      const result = parseServerEnv({
        UPSTASH_REDIS_REST_URL: "http://127.0.0.1:8079",
        UPSTASH_REDIS_REST_TOKEN: "local-dev-upstash-token",
      });

      expect(result).toEqual({
        UPSTASH_REDIS_REST_URL: "http://127.0.0.1:8079",
        UPSTASH_REDIS_REST_TOKEN: "local-dev-upstash-token",
      });
    });

    it("rejects missing Upstash credentials", () => {
      expect(() =>
        parseServerEnv({
          UPSTASH_REDIS_REST_URL: "http://127.0.0.1:8079",
          UPSTASH_REDIS_REST_TOKEN: "",
        }),
      ).toThrow(/Invalid server environment variables/);
    });

    it("throws if UNFURL_ALLOW_ORIGIN, CTFTIME_API_BASE, or DEVPOST_API_BASE is set in production or Vercel", () => {
      const base = {
        UPSTASH_REDIS_REST_URL: "http://127.0.0.1:8079",
        UPSTASH_REDIS_REST_TOKEN: "token",
      };

      for (const overrideKey of [
        "UNFURL_ALLOW_ORIGIN",
        "CTFTIME_API_BASE",
        "DEVPOST_API_BASE",
      ] as const) {
        expect(
          () =>
            parseServerEnv({
              ...base,
              NODE_ENV: "production",
              [overrideKey]: "http://127.0.0.1:54396",
            }),
          `expected ${overrideKey} to throw when NODE_ENV=production`,
        ).toThrow(/not permitted in production/i);

        expect(
          () =>
            parseServerEnv({
              ...base,
              NODE_ENV: "development",
              VERCEL_ENV: "preview",
              [overrideKey]: "http://127.0.0.1:54396",
            }),
          `expected ${overrideKey} to throw when VERCEL_ENV is set`,
        ).toThrow(/not permitted in production/i);

        // Allowed in non-production local/test runs
        const ok = parseServerEnv({
          ...base,
          NODE_ENV: "test",
          [overrideKey]: "http://127.0.0.1:54396/",
        });
        expect(ok[overrideKey]).toBe("http://127.0.0.1:54396");
      }
    });

    it("throws if GITHUB_API_BASE is set when VERCEL_ENV is present, and accepts GITHUB_TOKEN", () => {
      const base = {
        UPSTASH_REDIS_REST_URL: "http://127.0.0.1:8079",
        UPSTASH_REDIS_REST_TOKEN: "token",
      };

      expect(() =>
        parseServerEnv({
          ...base,
          VERCEL_ENV: "production",
          GITHUB_API_BASE: "http://127.0.0.1:54396",
        }),
      ).toThrow(/GITHUB_API_BASE not permitted in Vercel/i);

      const ok = parseServerEnv({
        ...base,
        GITHUB_TOKEN: "github_pat_example",
        GITHUB_API_BASE: "http://127.0.0.1:54396/",
      });
      expect(ok.GITHUB_TOKEN).toBe("github_pat_example");
      expect(ok.GITHUB_API_BASE).toBe("http://127.0.0.1:54396");
    });
  });
});
