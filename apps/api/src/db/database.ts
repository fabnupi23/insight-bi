import { Kysely, PostgresDialect } from "kysely";
import type { Pool } from "./pool.js";

/**
 * Row types of the tables the API reads. `mart.*` is produced by the ingestion pipeline
 * (src/ingest/transform.ts); `meta.*` by migrations and the pipeline. The API never writes.
 *
 * Numeric columns arrive from node-postgres as strings (exact decimals); queries cast the
 * aggregates they return to float8 explicitly, at the edge, after all arithmetic is done.
 */
export interface FactOrdersTable {
  invoice_no: string;
  order_type: "sale" | "return";
  order_ts: string;
  date_key: string;
  customer_id: string | null;
  country: string;
  lines: number;
  units: number;
  amount: string;
  customer_type: "new" | "returning" | "guest";
  segment: string;
}

/** One row per order and product (lines of the same product in one order are consolidated). */
export interface FactSalesTable {
  invoice_no: string;
  line_type: "sale" | "return";
  date_key: string;
  stock_code: string;
  quantity: number;
  amount: string;
  /** Source lines consolidated into this order/product row. */
  source_lines: number;
  customer_id: string | null;
  country: string;
  customer_type: "new" | "returning" | "guest";
  segment: string;
}

export interface DimCustomerTable {
  customer_id: string;
  country: string;
  first_order_date: string | null;
  cohort_month: string | null;
  last_order_date: string | null;
  frequency: number;
  recency_days: number | null;
  net_amount: string;
  r_score: number | null;
  f_score: number | null;
  m_score: number | null;
  segment: string;
}

export interface DimProductTable {
  stock_code: string;
  description: string;
}

export interface DimDateTable {
  date_key: string;
  week_start: string;
  month_start: string;
  iso_weekday: number;
}

export interface CustomerMonthsTable {
  customer_id: string;
  month: string;
  orders: number;
  amount: string;
}

export interface ExcludedLinesTable {
  rule: string;
  source_sheet: string;
  source_row: number;
  invoice_no: string | null;
  stock_code: string | null;
  description: string | null;
  quantity: number | null;
  unit_price: string | null;
  invoice_ts: string | null;
  customer_id: string | null;
  country: string | null;
}

export interface LoadRunsTable {
  id: number;
  status: "running" | "succeeded" | "failed";
  source_kind: "uci" | "fixture";
  source_name: string;
  source_sha256: string | null;
  started_at: Date;
  finished_at: Date | null;
  rows_read: number | null;
  rows_loaded: number | null;
  rules: { rule: string; rows: number; amount: number }[] | null;
  data_version: number | null;
  error: string | null;
}

export interface DataStateTable {
  singleton: boolean;
  data_version: number;
  load_run_id: number;
  published_at: Date;
}

export interface Database {
  "mart.fact_orders": FactOrdersTable;
  "mart.fact_sales": FactSalesTable;
  "mart.dim_customer": DimCustomerTable;
  "mart.dim_product": DimProductTable;
  "mart.dim_date": DimDateTable;
  "mart.customer_months": CustomerMonthsTable;
  "mart.excluded_lines": ExcludedLinesTable;
  "meta.load_runs": LoadRunsTable;
  "meta.data_state": DataStateTable;
}

export type Db = Kysely<Database>;

export function createDb(pool: Pool): Db {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
