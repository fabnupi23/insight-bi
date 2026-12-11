import "dotenv/config";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createDb } from "./db/database.js";
import { createPool } from "./db/pool.js";
import { createLogger } from "./lib/logger.js";
import { VERSION } from "./version.js";

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const pool = createPool(env.DATABASE_URL, {
  max: env.DB_POOL_SIZE,
  statementTimeoutMs: env.QUERY_TIMEOUT_MS,
  applicationName: "insightbi-api",
});
pool.on("error", (error) => logger.error({ err: error }, "idle database connection failed"));
const db = createDb(pool);

const server = createApp({ env, db, logger }).listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, environment: env.NODE_ENV, version: VERSION },
    "InsightBI API listening",
  );
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutting down");
  server.close(() => {
    db.destroy()
      .catch((error: unknown) => logger.error({ err: error }, "error closing the database pool"))
      .finally(() => process.exit(0));
  });
  // Force-exit if open connections do not drain in time.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
