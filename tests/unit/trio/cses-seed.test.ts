import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const CsesSeedRowSchema = z.object({
  task_id: z.number().int().positive(),
  title: z.string().min(1).max(200),
  category: z.string().min(1).max(100),
  sort_order: z.number().int().positive(),
});

const SEED_PATH = path.resolve(import.meta.dirname, "../../../supabase/seed/cses_problems.json");
const MIGRATION_PATH = path.resolve(
  import.meta.dirname,
  "../../../supabase/migrations/20261215000000_daily_trio.sql",
);

describe("CSES curated seed file", () => {
  it("contains valid, unique, sequentially ordered core CSES tasks", () => {
    const raw = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as unknown;
    const rows = z.array(CsesSeedRowSchema).parse(raw);

    expect(rows.length).toBeGreaterThanOrEqual(50);
    expect(rows.length).toBeLessThanOrEqual(70);

    const seenIds = new Set<number>();
    const seenOrders = new Set<number>();

    rows.forEach((row, index) => {
      expect(seenIds.has(row.task_id)).toBe(false);
      seenIds.add(row.task_id);

      expect(seenOrders.has(row.sort_order)).toBe(false);
      seenOrders.add(row.sort_order);

      // Strict sequential learning order 1..N
      expect(row.sort_order).toBe(index + 1);

      // Valid CSES public URL structure
      const url = new URL(`https://cses.fi/problemset/task/${String(row.task_id)}`);
      expect(url.hostname).toBe("cses.fi");
      expect(url.pathname).toBe(`/problemset/task/${String(row.task_id)}`);
    });
  });

  it("stays strictly in sync with the SQL migration seed", () => {
    const raw = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as Array<{
      task_id: number;
      title: string;
      category: string;
      sort_order: number;
    }>;
    const sql = fs.readFileSync(MIGRATION_PATH, "utf8");

    for (const row of raw) {
      const escapedTitle = row.title.replace(/'/g, "''");
      const escapedCategory = row.category.replace(/'/g, "''");
      const tuple = `(${String(row.task_id)}, '${escapedTitle}', '${escapedCategory}', ${String(row.sort_order)})`;
      expect(sql).toContain(tuple);
    }
  });
});
