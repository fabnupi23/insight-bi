import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, type Pool } from "../../src/db/pool.js";
import {
  buildFixtureParts,
  FIXTURE_SHEETS,
  writeFixtureWorkbook,
  writeWorkbook,
} from "../../src/ingest/fixture.js";
import { IngestError, runIngestion } from "../../src/ingest/pipeline.js";
import { createLogger } from "../../src/lib/logger.js";
import { FIXTURE_PATH, testDatabaseUrl } from "../support/database.js";
import { FIXTURE } from "../support/fixture-expectations.js";

const logger = createLogger("silent");
const source = { kind: "fixture" as const, name: "test fixture", path: FIXTURE_PATH };

let pool: Pool;
const scratch = join(tmpdir(), `insightbi-ingest-test-${process.pid}`);

beforeAll(async () => {
  pool = createPool(testDatabaseUrl(), { max: 4 });
  await writeFixtureWorkbook(FIXTURE_PATH);
});

afterAll(async () => {
  await pool.end();
  await rm(scratch, { recursive: true, force: true });
});

const state = async () =>
  (
    await pool.query<{ data_version: number; load_run_id: number }>(
      "SELECT data_version, load_run_id FROM meta.data_state",
    )
  ).rows[0]!;

describe("runIngestion", () => {
  it("classifies every row into exactly one rule and publishes a new version", async () => {
    const before = await state();
    const result = await runIngestion(pool, source, logger);

    expect(result.rowsRead).toBe(FIXTURE.rowsRead);
    expect(result.rowsLoaded).toBe(FIXTURE.rowsLoaded);
    expect(result.rules).toEqual(FIXTURE.rules);
    expect(result.dataVersion).toBe(before.data_version + 1);
    expect(result.timings.map((timing) => timing.step)).toContain("publish");

    const run = await pool.query(
      "SELECT status, rows_read, rows_loaded, rules, data_version, source_sha256 FROM meta.load_runs WHERE id = $1",
      [result.loadRunId],
    );
    expect(run.rows[0]).toMatchObject({
      status: "succeeded",
      rows_read: FIXTURE.rowsRead,
      rows_loaded: FIXTURE.rowsLoaded,
      rules: FIXTURE.rules,
      data_version: result.dataVersion,
    });
    expect(run.rows[0].source_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await state()).load_run_id).toBe(result.loadRunId);
  });

  it("builds the customer dimension and RFM scores computed by hand", async () => {
    const { rows } = await pool.query(
      `SELECT customer_id, country, frequency, recency_days, net_amount, r_score, f_score, m_score, segment
       FROM mart.dim_customer ORDER BY customer_id`,
    );
    expect(rows).toEqual(FIXTURE.customers);
  });

  it("consolidates lines of one product in one order and normalizes descriptions", async () => {
    const line = await pool.query(
      "SELECT quantity, amount, source_lines FROM mart.fact_sales WHERE invoice_no = '491001' AND stock_code = '84879'",
    );
    expect(line.rows).toEqual([{ quantity: 8, amount: "13.040", source_lines: 2 }]);

    const products = await pool.query(
      "SELECT stock_code, description FROM mart.dim_product ORDER BY stock_code",
    );
    expect(products.rows).toEqual([
      { stock_code: "22423", description: "REGENCY CAKESTAND 3 TIER" },
      { stock_code: "84879", description: "ASSORTED COLOUR BIRD ORNAMENT" },
      { stock_code: "85123A", description: "WHITE HANGING HEART T-LIGHT HOLDER" },
    ]);
  });

  it("classifies orders as new, returning or guest", async () => {
    const { rows } = await pool.query(
      "SELECT invoice_no, customer_type FROM mart.fact_orders ORDER BY order_ts, invoice_no",
    );
    expect(Object.fromEntries(rows.map((row) => [row.invoice_no, row.customer_type]))).toEqual({
      "489001": "new",
      "489002": "new",
      "489003": "guest",
      "489006": "returning",
      C489007: "returning",
      "491000": "new",
      "491001": "returning",
      "491002": "guest",
      "491005": "returning",
    });
  });

  it("keeps sheet-overlapping invoices once, from the earlier sheet", async () => {
    const { rows } = await pool.query(
      "SELECT rule, source_sheet FROM mart.excluded_lines WHERE invoice_no = '489006'",
    );
    expect(rows).toEqual([{ rule: "sheet_overlap", source_sheet: "Year 2010-2011" }]);
  });

  it("refuses to run while another ingestion holds the lock", async () => {
    const holder = await pool.connect();
    try {
      await holder.query("SELECT pg_advisory_lock(4242002)");
      await expect(runIngestion(pool, source, logger)).rejects.toBeInstanceOf(IngestError);
    } finally {
      await holder.query("SELECT pg_advisory_unlock(4242002)");
      holder.release();
    }
  });

  it("records a failed run and leaves the published data untouched", async () => {
    const before = await state();
    const broken = join(scratch, "missing-column.xlsx");
    const sheets = FIXTURE_SHEETS.slice(0, 1);
    const parts = buildFixtureParts(sheets);
    // Rename the "Country" header: the sheet no longer has all eight columns.
    const sheet = parts.get("xl/sharedStrings.xml")!.replace(">Country<", ">Region<");
    parts.set("xl/sharedStrings.xml", sheet);
    await writeWorkbook(broken, parts);

    await expect(runIngestion(pool, { ...source, path: broken }, logger)).rejects.toThrow(
      /missing country/,
    );

    const after = await state();
    expect(after).toEqual(before);
    const failed = await pool.query(
      "SELECT status, error, finished_at FROM meta.load_runs ORDER BY id DESC LIMIT 1",
    );
    expect(failed.rows[0].status).toBe("failed");
    expect(failed.rows[0].error).toMatch(/missing country/);
    expect(failed.rows[0].finished_at).not.toBeNull();
    const leftovers = await pool.query(
      "SELECT 1 FROM pg_namespace WHERE nspname IN ('mart_build', 'mart_old')",
    );
    expect(leftovers.rowCount).toBe(0);
  });

  it("rejects a workbook without data rows", async () => {
    const empty = join(scratch, "empty.xlsx");
    await writeWorkbook(empty, buildFixtureParts([{ name: "Empty", lines: [] }]));
    await expect(runIngestion(pool, { ...source, path: empty }, logger)).rejects.toThrow(
      /no data rows/,
    );
  });

  it("rejects a workbook where no row passes the rules", async () => {
    const rejected = join(scratch, "all-rejected.xlsx");
    await writeWorkbook(
      rejected,
      buildFixtureParts([
        {
          name: "Postage only",
          lines: [[1, "POST", "POSTAGE", 1, "2011-01-01 10:00", 18, null, "France"]],
        },
      ]),
    );
    await expect(runIngestion(pool, { ...source, path: rejected }, logger)).rejects.toThrow(
      /No row passed/,
    );
  });

  it("can publish again after failures (the fixture is reloaded for the API tests)", async () => {
    const result = await runIngestion(pool, source, logger);
    expect(result.rowsLoaded).toBe(FIXTURE.rowsLoaded);
  });
});
