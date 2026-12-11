import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../../src/db/migrate.js";
import { MIGRATIONS } from "../../src/db/migrations.js";
import { createPool, type Pool } from "../../src/db/pool.js";
import { createLogger } from "../../src/lib/logger.js";
import { testDatabaseUrl } from "../support/database.js";

let pool: Pool;
beforeAll(() => {
  pool = createPool(testDatabaseUrl(), { max: 4 });
});
afterAll(async () => {
  await pool.end();
});

describe("migrate", () => {
  it("is idempotent, also when several instances start at once", async () => {
    const results = await Promise.all([
      migrate(pool, createLogger("silent")),
      migrate(pool),
      migrate(pool),
    ]);
    expect(results).toEqual([[], [], []]);
    const { rows } = await pool.query<{ version: string }>(
      "SELECT version FROM public.schema_migrations ORDER BY version",
    );
    expect(rows.map((row) => row.version)).toEqual(
      MIGRATIONS.map((migration) => migration.version),
    );
  });

  it("applies pending migrations in order and rolls back a failing one", async () => {
    const probe = { version: "999_probe", sql: "CREATE TABLE public.migrate_probe (id integer)" };
    const broken = {
      version: "999_broken",
      sql: "CREATE TABLE public.migrate_probe_2 (id integer); SELECT 1/0",
    };
    try {
      expect(await migrate(pool, createLogger("silent"), [...MIGRATIONS, probe])).toEqual([
        "999_probe",
      ]);
      await expect(migrate(pool, undefined, [...MIGRATIONS, probe, broken])).rejects.toThrow(
        /division by zero/,
      );
      const tables = await pool.query(
        "SELECT tablename FROM pg_tables WHERE tablename LIKE 'migrate_probe%'",
      );
      expect(tables.rows).toEqual([{ tablename: "migrate_probe" }]);
      const versions = await pool.query(
        "SELECT version FROM public.schema_migrations WHERE version LIKE '999%'",
      );
      expect(versions.rows).toEqual([{ version: "999_probe" }]);
    } finally {
      await pool.query(
        "DROP TABLE IF EXISTS public.migrate_probe; DELETE FROM public.schema_migrations WHERE version LIKE '999%'",
      );
    }
  });

  it("guards load-run consistency in the schema", async () => {
    await expect(
      pool.query(
        "INSERT INTO meta.load_runs (status, source_kind, source_name, finished_at) VALUES ('running', 'uci', 'x', now())",
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      pool.query(
        "INSERT INTO meta.load_runs (status, source_kind, source_name, source_sha256) VALUES ('running', 'uci', 'x', 'not-a-hash')",
      ),
    ).rejects.toThrow(/check constraint/);
  });
});
