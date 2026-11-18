import pg from "pg";
import { describe, expect, it } from "vitest";

const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

describe("public schema Row Level Security coverage", () => {
  it("enforces RLS and FORCE RLS on every table in public", async () => {
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();

    try {
      const result = await client.query<{
        table_name: string;
        rls_enabled: boolean;
        rls_forced: boolean;
      }>(`
        select
          c.relname as table_name,
          c.relrowsecurity as rls_enabled,
          c.relforcerowsecurity as rls_forced
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind = 'r'
        order by c.relname;
      `);

      expect(result.rows.length).toBeGreaterThan(0);

      const unprotected = result.rows.filter((r) => !r.rls_enabled || !r.rls_forced);
      expect(unprotected).toEqual([]);
    } finally {
      await client.end();
    }
  });
});
