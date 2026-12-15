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

      // Ensure service_role always has explicit table privileges on every public table (D-019).
      const privs = await client.query<{
        table_name: string;
        can_select: boolean;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
      }>(`
        select
          c.relname as table_name,
          has_table_privilege('service_role', c.oid, 'SELECT') as can_select,
          has_table_privilege('service_role', c.oid, 'INSERT') as can_insert,
          has_table_privilege('service_role', c.oid, 'UPDATE') as can_update,
          has_table_privilege('service_role', c.oid, 'DELETE') as can_delete
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind = 'r'
        order by c.relname;
      `);

      const missingServiceRole = privs.rows.filter(
        (r) => !r.can_select || !r.can_insert || !r.can_update || !r.can_delete,
      );
      expect(missingServiceRole).toEqual([]);
    } finally {
      await client.end();
    }
  });
});
