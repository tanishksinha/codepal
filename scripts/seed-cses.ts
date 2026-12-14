import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../src/lib/db/types";

const CsesSeedRowSchema = z.object({
  task_id: z.number().int().positive(),
  title: z.string().min(1).max(200),
  category: z.string().min(1).max(100),
  sort_order: z.number().int().positive(),
});

const CsesSeedFileSchema = z.array(CsesSeedRowSchema).min(1);

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) {
    throw new Error("SUPABASE_SECRET_KEY must be set to seed cses_problems.");
  }

  const seedPath = path.resolve(import.meta.dirname, "../supabase/seed/cses_problems.json");
  const raw = JSON.parse(fs.readFileSync(seedPath, "utf8")) as unknown;
  const rows = CsesSeedFileSchema.parse(raw);

  const client = createClient<Database>(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { error } = await client.from("cses_problems").upsert(rows, { onConflict: "task_id" });
  if (error) {
    throw new Error(`Failed to seed cses_problems: ${error.message}`);
  }

  process.stdout.write(`Seeded ${String(rows.length)} CSES problems.\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
