import type { PoolClient, Pool } from "../db/pool.js";
import type { Logger } from "../lib/logger.js";
import { sha256File } from "./dataset.js";
import { toSourceLines } from "./source.js";
import { loadStaging } from "./staging.js";
import {
  ACCEPTED_SUMMARY_SQL,
  QUALITY_SUMMARY_SQL,
  REJECTION_RULES,
  TRANSFORM_STEPS,
} from "./transform.js";
import { readXlsxRows } from "./xlsx.js";

/** Arbitrary constant: only one ingestion may run against a database at a time. */
const INGEST_LOCK = 4_242_002;

export interface IngestSource {
  kind: "uci" | "fixture";
  /** Human-readable source name, stored with the run. */
  name: string;
  /** Path of the `.xlsx` workbook to load. */
  path: string;
}

/** Rows and amount per outcome: every quality rule, then the accepted `sale` / `return`. */
export interface RuleSummary {
  rule: string;
  rows: number;
  amount: number;
}

export interface IngestResult {
  loadRunId: number;
  dataVersion: number;
  rowsRead: number;
  rowsLoaded: number;
  rules: RuleSummary[];
  /** Duration of each phase in milliseconds, in execution order. */
  timings: { step: string; ms: number }[];
}

export class IngestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestError";
  }
}

/**
 * Loads a workbook and publishes it as the new dataset:
 *
 * 1. stream the workbook into `staging.raw_sales` (COPY);
 * 2. build the star schema in `mart_build` (see transform.ts);
 * 3. check that every staged row was accounted for exactly once;
 * 4. publish: swap `mart_build` in for `mart` and bump `meta.data_state.data_version` in one
 *    transaction, so readers see the old dataset or the new one, never a mix.
 *
 * Each run is recorded in `meta.load_runs`, failures included. A failed run leaves the
 * published dataset untouched.
 */
export async function runIngestion(
  pool: Pool,
  source: IngestSource,
  logger: Logger,
): Promise<IngestResult> {
  const client = await pool.connect();
  let loadRunId: number | null = null;
  let locked = false;
  try {
    const lock = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [
      INGEST_LOCK,
    ]);
    locked = lock.rows[0]!.ok;
    if (!locked)
      throw new IngestError("Another ingestion is already running against this database");

    // The build is a batch job: no statement limit, and enough memory for sorts and hashes.
    await client.query("SET statement_timeout = 0");
    await client.query("SET work_mem = '128MB'");

    const sha256 = await sha256File(source.path);
    const run = await client.query<{ id: number }>(
      `INSERT INTO meta.load_runs (status, source_kind, source_name, source_sha256)
       VALUES ('running', $1, $2, $3) RETURNING id`,
      [source.kind, source.name, sha256],
    );
    loadRunId = run.rows[0]!.id;
    logger.info({ loadRunId, source: source.name, kind: source.kind }, "ingestion started");

    const timings: IngestResult["timings"] = [];
    const timed = async <T>(step: string, work: () => Promise<T>): Promise<T> => {
      const started = performance.now();
      const result = await work();
      const ms = Math.round(performance.now() - started);
      timings.push({ step, ms });
      logger.info({ loadRunId, step, ms }, "ingestion step done");
      return result;
    };

    const rowsRead = await timed("load staging", () =>
      loadStaging(client, toSourceLines(readXlsxRows(source.path))),
    );
    if (rowsRead === 0) throw new IngestError("The workbook contains no data rows");

    for (const step of TRANSFORM_STEPS) {
      await timed(step.name, () => client.query(step.sql));
    }

    const rules = await summarize(client);
    const accounted = rules.reduce((total, rule) => total + rule.rows, 0);
    if (accounted !== rowsRead) {
      throw new IngestError(`Row accounting mismatch: read ${rowsRead}, classified ${accounted}`);
    }
    const rowsLoaded = rules
      .filter((rule) => rule.rule === "sale" || rule.rule === "return")
      .reduce((total, rule) => total + rule.rows, 0);
    if (rowsLoaded === 0) throw new IngestError("No row passed the quality rules");

    const dataVersion = await timed("publish", () =>
      publish(client, loadRunId!, rowsRead, rowsLoaded, rules),
    );
    // The previous dataset is no longer referenced; dropping it waits for in-flight readers.
    await timed("cleanup", async () => {
      await client.query("DROP SCHEMA IF EXISTS mart_old CASCADE");
      await client.query("TRUNCATE staging.raw_sales");
    });

    logger.info({ loadRunId, dataVersion, rowsRead, rowsLoaded }, "ingestion published");
    return { loadRunId, dataVersion, rowsRead, rowsLoaded, rules, timings };
  } catch (error) {
    await recordFailure(client, loadRunId, error, logger);
    throw error;
  } finally {
    if (locked)
      await client.query("SELECT pg_advisory_unlock($1)", [INGEST_LOCK]).catch(() => undefined);
    client.release();
  }
}

async function summarize(client: PoolClient): Promise<RuleSummary[]> {
  const rejected = await client.query<RuleSummary>(QUALITY_SUMMARY_SQL);
  const accepted = await client.query<RuleSummary>(ACCEPTED_SUMMARY_SQL);
  const counts = new Map<string, RuleSummary>();
  for (const row of [...rejected.rows, ...accepted.rows]) counts.set(row.rule, row);
  // Every rule is listed, zeros included, in rule order: the data-quality page shows them all.
  return [...REJECTION_RULES, "sale", "return"].map(
    (rule) => counts.get(rule) ?? { rule, rows: 0, amount: 0 },
  );
}

async function publish(
  client: PoolClient,
  loadRunId: number,
  rowsRead: number,
  rowsLoaded: number,
  rules: RuleSummary[],
): Promise<number> {
  await client.query("BEGIN");
  try {
    // Serialize concurrent publishers on the state row, then swap the schemas.
    const state = await client.query<{ data_version: number }>(
      "SELECT data_version FROM meta.data_state FOR UPDATE",
    );
    const dataVersion = (state.rows[0]?.data_version ?? 0) + 1;
    await client.query("DROP SCHEMA IF EXISTS mart_old CASCADE");
    const current = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 'mart'");
    if (current.rowCount) await client.query("ALTER SCHEMA mart RENAME TO mart_old");
    await client.query("ALTER SCHEMA mart_build RENAME TO mart");
    await client.query(
      `INSERT INTO meta.data_state (singleton, data_version, load_run_id, published_at)
       VALUES (true, $1, $2, now())
       ON CONFLICT (singleton) DO UPDATE
         SET data_version = EXCLUDED.data_version,
             load_run_id  = EXCLUDED.load_run_id,
             published_at = EXCLUDED.published_at`,
      [dataVersion, loadRunId],
    );
    await client.query(
      `UPDATE meta.load_runs
          SET status = 'succeeded', finished_at = now(), rows_read = $2, rows_loaded = $3,
              rules = $4::jsonb, data_version = $5
        WHERE id = $1`,
      [loadRunId, rowsRead, rowsLoaded, JSON.stringify(rules), dataVersion],
    );
    await client.query("COMMIT");
    return dataVersion;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function recordFailure(
  client: PoolClient,
  loadRunId: number | null,
  error: unknown,
  logger: Logger,
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  logger.error({ loadRunId, err: error }, "ingestion failed");
  try {
    await client.query("ROLLBACK").catch(() => undefined);
    await client.query("DROP SCHEMA IF EXISTS mart_build CASCADE");
    if (loadRunId !== null) {
      await client.query(
        `UPDATE meta.load_runs SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1`,
        [loadRunId, message.slice(0, 2_000)],
      );
    }
  } catch (cleanupError) {
    logger.error({ loadRunId, err: cleanupError }, "could not record the failed ingestion");
  }
}
