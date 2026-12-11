import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { migrate } from "../db/migrate.js";
import { createPool } from "../db/pool.js";
import { DATASET, ensureDataset } from "../ingest/dataset.js";
import { writeFixtureWorkbook } from "../ingest/fixture.js";
import { type IngestSource, runIngestion } from "../ingest/pipeline.js";
import type { Logger } from "../lib/logger.js";
import { dataDir, run, setup } from "./shared.js";

const USAGE = `Usage: ingest [--fixture | --file <workbook.xlsx>]

  (no option)   download (if needed), verify and load the UCI Online Retail II dataset
  --fixture     load the small hand-built fixture workbook (tests, demos, CI)
  --file PATH   load another workbook with the Online Retail column layout`;

let logger: Logger | undefined;

run(
  async () => {
    const { values } = parseArgs({
      options: {
        fixture: { type: "boolean" },
        file: { type: "string" },
        help: { type: "boolean" },
      },
    });
    if (values.help) {
      console.log(USAGE);
      return;
    }
    if (values.fixture && values.file)
      throw new Error(`--fixture and --file are exclusive\n\n${USAGE}`);

    const context = setup();
    logger = context.logger;
    const pool = createPool(context.env.DATABASE_URL, {
      max: 1,
      applicationName: "insightbi-ingest",
    });
    let temporary: string | null = null;
    try {
      await migrate(pool, logger);
      let source: IngestSource;
      if (values.fixture) {
        temporary = join(tmpdir(), `insightbi-fixture-${process.pid}.xlsx`);
        await writeFixtureWorkbook(temporary);
        source = { kind: "fixture", name: "InsightBI fixture workbook", path: temporary };
      } else if (values.file) {
        // npm runs workspace scripts from apps/api; resolve against the caller's directory.
        const base = process.env.INIT_CWD ?? process.cwd();
        source = { kind: "uci", name: `Workbook ${values.file}`, path: resolve(base, values.file) };
      } else {
        const path = await ensureDataset(dataDir(), { log: (message) => logger?.info(message) });
        source = { kind: "uci", name: DATASET.name, path };
      }
      const result = await runIngestion(pool, source, logger);
      logger.info(
        {
          dataVersion: result.dataVersion,
          rowsRead: result.rowsRead,
          rowsLoaded: result.rowsLoaded,
          rules: result.rules,
        },
        "dataset published",
      );
    } finally {
      await pool.end();
      if (temporary) await rm(temporary, { force: true });
    }
  },
  () => logger,
);
