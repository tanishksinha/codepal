import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildExportFilename,
  EXPORTED_USER_TABLES,
  redactIcsTokenForExport,
  redactNotificationChannelForExport,
  SHARED_CACHE_TABLES,
} from "@/lib/account/export-schema";

const ROOT = path.resolve(import.meta.dirname, "../../..");

function collectPublicTablesFromMigrations(): string[] {
  const migrationsDir = path.join(ROOT, "supabase/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const tables = new Set<string>();
  const re = /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z0-9_]+)/gi;
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    for (const match of sql.matchAll(re)) {
      if (match[1]) tables.add(match[1]);
    }
  }
  return [...tables].sort();
}

describe("user data export coverage & secret redaction (SPEC 8.8, D-039)", () => {
  it("covers every per-user table created across all SQL migrations", () => {
    const allMigrationTables = collectPublicTablesFromMigrations();
    const accounted = new Set<string>([...EXPORTED_USER_TABLES, ...SHARED_CACHE_TABLES]);

    // Every table in public must be explicitly classified as either exported user data or shared cache.
    const missing = allMigrationTables.filter((t) => !accounted.has(t));
    expect(missing).toEqual([]);

    // No table may appear in both sets.
    const overlap = EXPORTED_USER_TABLES.filter((t) =>
      (SHARED_CACHE_TABLES as readonly string[]).includes(t),
    );
    expect(overlap).toEqual([]);
  });

  it("strips notification channel config ciphertext and keeps only masked hints", () => {
    const raw = {
      id: "ch-1",
      type: "discord",
      hint: "discord …/abcd",
      verified_at: "2026-12-10T00:00:00Z",
      enabled: true,
      failure_count: 0,
      disabled_reason: null,
      last_success_at: "2026-12-15T00:00:00Z",
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-15T00:00:00Z",
      config: { v: 1, kid: "k1", iv: "secret-iv", ct: "secret-ct", tag: "secret-tag" },
    };

    const exported = redactNotificationChannelForExport(raw);
    expect(exported).not.toHaveProperty("config");
    expect(exported.hint).toBe("discord …/abcd");
    expect(exported.type).toBe("discord");
  });

  it("omits raw ICS feed token while preserving rotated_at metadata", () => {
    const raw = {
      user_id: "u-1",
      token: "super-secret-32-byte-calendar-token",
      rotated_at: "2026-12-12T05:00:00Z",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-12T05:00:00Z",
    };

    const exported = redactIcsTokenForExport(raw);
    expect(exported).not.toHaveProperty("token");
    expect(exported.rotated_at).toBe("2026-12-12T05:00:00Z");
  });

  it("formats deterministic UTC download filenames", () => {
    expect(buildExportFilename(new Date("2026-12-16T02:45:00.000Z"))).toBe(
      "cockpit-export-2026-12-16.json",
    );
  });

  it("never selects ics_tokens.token or notification_channels.config in export query code", () => {
    const exportDbPath = path.join(ROOT, "src/lib/db/export.ts");
    const content = fs.readFileSync(exportDbPath, "utf8");
    const icsSelect = content.match(/from\(["']ics_tokens["']\)\s*\.select\(([^)]+)\)/);
    expect(icsSelect).not.toBeNull();
    expect(icsSelect?.[1]).not.toMatch(/\*|\btoken\b/);

    const channelSelect = content.match(
      /from\(["']notification_channels["']\)\s*\.select\(([^)]+)\)/,
    );
    expect(channelSelect).not.toBeNull();
    expect(channelSelect?.[1]).not.toMatch(/\*|\bconfig\b/);
  });
});
