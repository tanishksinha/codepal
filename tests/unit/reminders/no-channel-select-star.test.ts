import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const SCAN_DIRS = ["src", "workers"];
const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs"]);

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(full);
    }
  }
  return results;
}

describe("notification_channels secret column guard", () => {
  it("forbids selecting * from notification_channels anywhere in src/ or workers/", () => {
    const violations: string[] = [];

    // Matches Supabase query builder `.from("notification_channels")...select("*")`
    // as well as raw SQL `select * from [public.]notification_channels`.
    const supabaseSelectStarRe =
      /\.from\(\s*["'`]notification_channels["'`]\s*\)[\s\S]{0,160}?\.select\(\s*["'`]\s*\*\s*["'`]/gi;
    const rawSqlSelectStarRe = /select\s+\*\s+from\s+(?:public\.)?notification_channels\b/gi;

    for (const relDir of SCAN_DIRS) {
      for (const file of walkFiles(path.join(ROOT, relDir))) {
        const content = fs.readFileSync(file, "utf8");
        if (supabaseSelectStarRe.test(content) || rawSqlSelectStarRe.test(content)) {
          violations.push(path.relative(ROOT, file));
        }
        supabaseSelectStarRe.lastIndex = 0;
        rawSqlSelectStarRe.lastIndex = 0;
      }
    }

    expect(violations).toEqual([]);
  });
});
