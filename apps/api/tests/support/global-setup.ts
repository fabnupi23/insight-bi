import "dotenv/config";
import { migrate } from "../../src/db/migrate.js";
import { createPool } from "../../src/db/pool.js";
import { writeFixtureWorkbook } from "../../src/ingest/fixture.js";
import { runIngestion } from "../../src/ingest/pipeline.js";
import { createLogger } from "../../src/lib/logger.js";
import { FIXTURE_PATH, testDatabaseUrl } from "./database.js";

/** Rebuilds the test database from scratch and publishes the fixture once per run. */
export default async function setup(): Promise<void> {
  const pool = createPool(testDatabaseUrl(), { max: 2 });
  try {
    await pool.query(
      "DROP SCHEMA IF EXISTS meta, staging, mart, mart_build, mart_old CASCADE; DROP TABLE IF EXISTS public.schema_migrations",
    );
    await migrate(pool);
    await writeFixtureWorkbook(FIXTURE_PATH);
    await runIngestion(
      pool,
      { kind: "fixture", name: "test fixture", path: FIXTURE_PATH },
      createLogger("silent"),
    );
  } finally {
    await pool.end();
  }
}
