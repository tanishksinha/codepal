import { describe, expect, it } from "vitest";
import { isSameOriginRequest, sanitizeNextPath } from "@/lib/auth/redirect";
import { isProtectedPathname } from "@/lib/supabase/proxy";

describe("auth redirect and route protection helpers", () => {
  describe("sanitizeNextPath", () => {
    it("allows safe internal paths starting with a single slash", () => {
      expect(sanitizeNextPath("/today")).toBe("/today");
      expect(sanitizeNextPath("/upsolve?filter=wa")).toBe("/upsolve?filter=wa");
    });

    it("falls back to /today for external URLs, protocol-relative URLs, or backslashes", () => {
      expect(sanitizeNextPath(null)).toBe("/today");
      expect(sanitizeNextPath("")).toBe("/today");
      expect(sanitizeNextPath("https://evil.example/phish")).toBe("/today");
      expect(sanitizeNextPath("//evil.example/phish")).toBe("/today");
      expect(sanitizeNextPath("/\\evil.example")).toBe("/today");
      expect(sanitizeNextPath("today")).toBe("/today");
    });
  });

  describe("isProtectedPathname", () => {
    it("identifies signed-in routes and allows the public landing page", () => {
      expect(isProtectedPathname("/")).toBe(false);
      expect(isProtectedPathname("/auth/callback")).toBe(false);
      expect(isProtectedPathname("/today")).toBe(true);
      expect(isProtectedPathname("/contests")).toBe(true);
      expect(isProtectedPathname("/upsolve")).toBe(true);
      expect(isProtectedPathname("/hackathons")).toBe(true);
      expect(isProtectedPathname("/activity")).toBe(true);
      expect(isProtectedPathname("/settings")).toBe(true);
      expect(isProtectedPathname("/onboarding")).toBe(true);
    });
  });

  describe("isSameOriginRequest", () => {
    it("accepts requests whose Origin matches the site or request origin", () => {
      const req = new Request("http://localhost:3000/auth/signout", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      });
      expect(isSameOriginRequest(req, "http://localhost:3000")).toBe(true);
    });

    it("rejects cross-origin POST requests", () => {
      const req = new Request("http://localhost:3000/auth/signout", {
        method: "POST",
        headers: { origin: "https://attacker.example" },
      });
      expect(isSameOriginRequest(req, "http://localhost:3000")).toBe(false);
    });
  });
});
