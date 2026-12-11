/**
 * Schema migrations, applied in order by `migrate()`. Only the `meta` (load bookkeeping) and
 * `staging` schemas are migrated. The `mart` schema (the star schema the dashboards read) is
 * rebuilt from scratch by every ingestion run and published atomically; see
 * src/ingest/transform.ts.
 */
export const MIGRATIONS: readonly { version: string; sql: string }[] = [
  {
    version: "001_init",
    sql: `
CREATE SCHEMA IF NOT EXISTS meta;
CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE meta.load_runs (
  id            serial PRIMARY KEY,
  status        text NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  source_kind   text NOT NULL CHECK (source_kind IN ('uci', 'fixture')),
  source_name   text NOT NULL,
  source_sha256 text CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  rows_read     integer CHECK (rows_read >= 0),
  rows_loaded   integer CHECK (rows_loaded >= 0),
  -- [{ "rule": "...", "rows": n, "amount": x }], one entry per quality rule
  rules         jsonb,
  data_version  integer,
  error         text,
  CHECK ((status = 'running') = (finished_at IS NULL))
);

-- Exactly one row once data has been published: which load the dashboards are reading.
CREATE TABLE meta.data_state (
  singleton    boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  data_version integer NOT NULL CHECK (data_version > 0),
  load_run_id  integer NOT NULL REFERENCES meta.load_runs (id),
  published_at timestamptz NOT NULL
);

-- Raw rows exactly as read from the workbook (all text). UNLOGGED: it is rebuilt by every
-- run, so crash safety is not worth the write-ahead-log cost on a million rows.
CREATE UNLOGGED TABLE staging.raw_sales (
  source_sheet text    NOT NULL,
  source_row   integer NOT NULL,
  invoice      text,
  stock_code   text,
  description  text,
  quantity     text,
  invoice_ts   text,
  price        text,
  customer_id  text,
  country      text
);
`,
  },
];
