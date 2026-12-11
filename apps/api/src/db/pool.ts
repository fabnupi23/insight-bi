import pg from "pg";
import { QueryTimeoutError } from "../lib/errors.js";

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;

/** PostgreSQL error code for a statement cancelled by `statement_timeout`. */
const QUERY_CANCELED = "57014";

export interface PoolOptions {
  max?: number;
  /** Per-statement limit in ms (the API sets one; the ingestion pipeline does not). */
  statementTimeoutMs?: number;
  applicationName?: string;
}

/**
 * Creates a connection pool. Every connection runs with `TimeZone=UTC`: invoice times in
 * the dataset are wall-clock times without a zone and are stored as `timestamp` (without
 * time zone), so nothing may be shifted by the server's or the session's zone.
 */
export function createPool(connectionString: string, options: PoolOptions = {}): Pool {
  const settings = ["-c TimeZone=UTC"];
  if (options.statementTimeoutMs)
    settings.push(`-c statement_timeout=${options.statementTimeoutMs}`);
  return new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    options: settings.join(" "),
    application_name: options.applicationName ?? "insightbi",
    types: { getTypeParser },
  });
}

const DATE = 1082;
const TIMESTAMP = 1114;

/**
 * `date` and `timestamp` (without time zone) stay text ("2011-12-09", "2011-12-09 12:50:00"):
 * node-postgres would otherwise turn them into JS Dates in the *process's* local zone and
 * shift calendar days depending on where the API runs. Per pool, not global.
 */
const getTypeParser = ((oid: number, format?: "text" | "binary"): unknown =>
  oid === DATE || oid === TIMESTAMP
    ? (value: string) => value
    : (pg.types.getTypeParser(oid, format) as unknown)) as typeof pg.types.getTypeParser;

/** Maps driver errors that have a client-facing meaning (timeouts) to app errors. */
export function translateDbError(error: unknown): unknown {
  if (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === QUERY_CANCELED
  ) {
    return new QueryTimeoutError();
  }
  return error;
}
