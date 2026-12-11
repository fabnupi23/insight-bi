import type { Logger } from "../lib/logger.js";
import { MIGRATIONS } from "./migrations.js";
import type { Pool } from "./pool.js";

/** Arbitrary constant: serializes concurrent `migrate()` calls (several containers starting). */
const MIGRATION_LOCK = 4_242_001;

/** Applies pending migrations, each in its own transaction. Returns the versions applied. */
export async function migrate(
  pool: Pool,
  logger?: Logger,
  migrations: readonly { version: string; sql: string }[] = MIGRATIONS,
): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        version    text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query<{ version: string }>(
      "SELECT version FROM public.schema_migrations",
    );
    const done = new Set(rows.map((row) => row.version));
    const applied: string[] = [];
    for (const migration of migrations) {
      if (done.has(migration.version)) continue;
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query("INSERT INTO public.schema_migrations (version) VALUES ($1)", [
          migration.version,
        ]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
      logger?.info({ version: migration.version }, "migration applied");
      applied.push(migration.version);
    }
    return applied;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => undefined);
    client.release();
  }
}
