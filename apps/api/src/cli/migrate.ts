import { migrate } from "../db/migrate.js";
import { createPool } from "../db/pool.js";
import type { Logger } from "../lib/logger.js";
import { run, setup } from "./shared.js";

let logger: Logger | undefined;

run(
  async () => {
    const context = setup();
    logger = context.logger;
    const pool = createPool(context.env.DATABASE_URL, {
      max: 1,
      applicationName: "insightbi-migrate",
    });
    try {
      const applied = await migrate(pool, logger);
      logger.info({ applied }, applied.length ? "migrations applied" : "database is up to date");
    } finally {
      await pool.end();
    }
  },
  () => logger,
);
