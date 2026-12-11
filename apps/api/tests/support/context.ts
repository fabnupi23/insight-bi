import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { createDb, type Db } from "../../src/db/database.js";
import { createPool, type Pool } from "../../src/db/pool.js";
import { createLogger } from "../../src/lib/logger.js";
import { testDatabaseUrl } from "./database.js";

export interface TestContext {
  pool: Pool;
  db: Db;
  app: Express;
  close(): Promise<void>;
}

export function createTestContext(
  options: { rateLimit?: number; statementTimeoutMs?: number } = {},
): TestContext {
  const pool = createPool(testDatabaseUrl(), {
    max: 4,
    statementTimeoutMs: options.statementTimeoutMs ?? 5_000,
  });
  const db = createDb(pool);
  const app = createApp({
    env: { API_RATE_LIMIT: options.rateLimit ?? 10_000, TRUST_PROXY: 0 },
    db,
    logger: createLogger("silent"),
  });
  return { pool, db, app, close: () => db.destroy() };
}
