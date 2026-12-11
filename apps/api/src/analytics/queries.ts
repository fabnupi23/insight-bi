import { type RawBuilder, sql } from "kysely";
import type { Db } from "../db/database.js";
import { translateDbError } from "../db/pool.js";
import { DATASET } from "../ingest/dataset.js";
import { REJECTION_RULES } from "../ingest/transform.js";
import { NoDataError, ValidationError } from "../lib/errors.js";
import {
  CUSTOMER_TYPES,
  DIMENSIONS,
  type Dimension,
  GRAINS,
  type Grain,
  SEGMENTS,
} from "./catalog.js";
import { type Comparison, comparisonRange, type DataRange, type Filters } from "./filters.js";
import {
  isAdditive,
  METRIC_IDS,
  METRICS,
  type MetricDefinition,
  type MetricId,
  metricExpression,
} from "./metrics.js";

/** PostgreSQL "undefined_table": migrations or the first ingestion have not run yet. */
const UNDEFINED_TABLE = "42P01";

async function run<T>(query: RawBuilder<T>, db: Db): Promise<T[]> {
  try {
    return (await query.execute(db)).rows;
  } catch (error) {
    if ((error as { code?: string }).code === UNDEFINED_TABLE) throw new NoDataError();
    throw translateDbError(error);
  }
}

// ------------------------------------------------------------------ data state

export interface DataState extends DataRange {
  dataVersion: number;
  publishedAt: string;
  loadRunId: number;
}

/** Which dataset is published (its version keys every cache) and the dates it covers. */
export async function getDataState(db: Db): Promise<DataState> {
  const rows = await run(
    sql<{
      data_version: number;
      published_at: Date;
      load_run_id: number;
      min_date: string;
      max_date: string;
    }>`
      SELECT s.data_version, s.published_at, s.load_run_id,
             (SELECT min(date_key) FROM mart.dim_date) AS min_date,
             (SELECT max(date_key) FROM mart.dim_date) AS max_date
      FROM meta.data_state s`,
    db,
  );
  const row = rows[0];
  if (!row) throw new NoDataError();
  return {
    dataVersion: row.data_version,
    publishedAt: row.published_at.toISOString(),
    loadRunId: row.load_run_id,
    minDate: row.min_date,
    maxDate: row.max_date,
  };
}

// ------------------------------------------------------------------ shared SQL

type Alias = "o" | "s";

/** The filter predicate for a fact alias. Every value is a bound parameter. */
function where(
  alias: Alias,
  filters: Pick<Filters, "countries" | "segments" | "customerTypes">,
  from: string,
  to: string,
) {
  const a = sql.raw(alias);
  const parts = [sql`${a}.date_key BETWEEN ${from}::date AND ${to}::date`];
  if (filters.countries.length) parts.push(sql`${a}.country = ANY(${filters.countries}::text[])`);
  if (filters.segments.length) parts.push(sql`${a}.segment = ANY(${filters.segments}::text[])`);
  if (filters.customerTypes.length)
    parts.push(sql`${a}.customer_type = ANY(${filters.customerTypes}::text[])`);
  return sql.join(parts, sql` AND `);
}

const fact = (alias: Alias) => sql.raw(alias === "o" ? "mart.fact_orders o" : "mart.fact_sales s");
const expression = (id: MetricId, alias: Alias) =>
  sql.raw(metricExpression(id, alias === "o" ? "orders" : "lines"));

// ------------------------------------------------------------------ KPIs

export interface KpiValue {
  metric: MetricId;
  value: number | null;
  previous: number | null;
  /** Relative change versus the comparison period; null when it cannot be computed. */
  change: number | null;
}

export interface KpiResult {
  period: { from: string; to: string };
  comparison: {
    type: Comparison;
    from: string;
    to: string;
    coverage: "full" | "partial" | "none";
  } | null;
  values: KpiValue[];
}

async function metricValues(db: Db, ids: MetricId[], filters: Filters, from: string, to: string) {
  const columns = sql.join(ids.map((id) => sql`${expression(id, "o")} AS ${sql.id(id)}`));
  const [row] = await run(
    sql<Record<MetricId, number | null>>`
    SELECT ${columns} FROM ${fact("o")} WHERE ${where("o", filters, from, to)}`,
    db,
  );
  return row!;
}

export async function getKpis(
  db: Db,
  filters: Filters,
  range: DataRange,
  ids: MetricId[] = METRIC_IDS,
  comparison: Comparison = "none",
): Promise<KpiResult> {
  const current = await metricValues(db, ids, filters, filters.from, filters.to);
  const compared = comparisonRange(filters.from, filters.to, comparison);
  let coverage: "full" | "partial" | "none" = "none";
  let previous: Record<string, number | null> | null = null;
  if (compared) {
    coverage =
      compared.to < range.minDate ? "none" : compared.from < range.minDate ? "partial" : "full";
    // A comparison period before the data starts would read as "zero last year": say nothing instead.
    if (coverage !== "none")
      previous = await metricValues(db, ids, filters, compared.from, compared.to);
  }
  return {
    period: { from: filters.from, to: filters.to },
    comparison: compared ? { type: comparison, ...compared, coverage } : null,
    values: ids.map((id) => {
      const value = current[id];
      const before = previous?.[id] ?? null;
      const change =
        value !== null && before !== null && before !== 0 && coverage === "full"
          ? (value - before) / Math.abs(before)
          : null;
      return { metric: id, value, previous: before, change };
    }),
  };
}

// ------------------------------------------------------------------ time series

export interface TimeseriesPoint {
  period: string;
  value: number | null;
  /** The bucket is only partly inside the selected range or the data (e.g. a month cut short). */
  partial: boolean;
}

export async function getTimeseries(
  db: Db,
  filters: Filters,
  id: MetricId,
  grain: Grain,
): Promise<TimeseriesPoint[]> {
  if (!GRAINS.includes(grain)) throw new ValidationError(`Unknown grain ${grain}`);
  const step = sql.raw(`interval '1 ${grain}'`);
  const unit = sql.lit(grain);
  const rows = await run(
    sql<{ period: string; bucket_end: string; value: number | null }>`
    SELECT b.period::date AS period,
           (b.period + ${step} - interval '1 day')::date AS bucket_end,
           ${expression(id, "o")} AS value
    FROM generate_series(date_trunc(${unit}, ${filters.from}::timestamp), ${filters.to}::timestamp, ${step}) AS b(period)
    LEFT JOIN ${fact("o")}
      ON o.date_key >= b.period::date AND o.date_key < (b.period + ${step})::date
     AND ${where("o", filters, filters.from, filters.to)}
    GROUP BY b.period
    ORDER BY b.period`,
    db,
  );
  return rows.map((row) => ({
    period: row.period,
    value: row.value,
    partial: row.period < filters.from || row.bucket_end > filters.to,
  }));
}

// ------------------------------------------------------------------ breakdown

export interface BreakdownRow {
  key: string | null;
  label: string;
  value: number | null;
  /** Share of the total, for additive metrics only. */
  share: number | null;
  /** How many dimension members the row aggregates (more than one only for "Other"). */
  members: number;
}

export interface BreakdownResult {
  dimension: Dimension;
  metric: MetricId;
  total: number | null;
  rows: BreakdownRow[];
}

/**
 * The top `limit` members of a dimension by a metric, plus one "Other" row for the rest and
 * the overall total.
 *
 * Additive metrics need one (parallel) aggregation: "Other" and the total are sums of the
 * per-member values, taken with window functions. Other metrics (ratios, distinct counts)
 * cannot be summed, so "Other" and the total are re-aggregated from the facts in a second
 * pass grouped by a boolean "is in the top N" flag, which keeps ratios correct.
 */
export async function getBreakdown(
  db: Db,
  filters: Filters,
  dimension: Dimension,
  id: MetricId,
  limit: number,
): Promise<BreakdownResult> {
  const { column, lineLevelOnly } = DIMENSIONS[dimension];
  const alias: Alias = lineLevelOnly ? "s" : "o";
  if (alias === "s" && !("lines" in METRICS[id])) {
    throw new ValidationError(`Metric ${id} is not available per ${dimension}`, [
      { path: "metric", message: `not defined per ${dimension}` },
    ]);
  }
  const a = sql.raw(alias);
  const col = sql.raw(column);
  const metricSql = expression(id, alias);
  const predicate = where(alias, filters, filters.from, filters.to);
  const additive = isAdditive(id, alias === "o" ? "orders" : "lines");

  const top = await run(
    sql<{
      key: string;
      value: number | null;
      members: number;
      total: number | null;
      other: number | null;
    }>`
    WITH grouped AS (
      SELECT ${a}.${col} AS key, ${metricSql} AS value
      FROM ${fact(alias)} WHERE ${predicate}
      GROUP BY 1
    ),
    ranked AS (
      SELECT key, value, row_number() OVER (ORDER BY value DESC NULLS LAST, key) AS rank FROM grouped
    )
    SELECT key, value,
           (count(*) OVER ())::integer AS members,
           -- Summed as numeric: float8 sums would add noise (18927435.64999996).
           (sum(value::numeric) OVER ())::float8 AS total,
           (sum(value::numeric) FILTER (WHERE rank > ${limit}) OVER ())::float8 AS other
    FROM ranked
    ORDER BY rank
    LIMIT ${limit}`,
    db,
  );

  const members = top[0]?.members ?? 0;
  const restCount = members - top.length;
  let total = top[0]?.total ?? null;
  let other = top[0]?.other ?? null;
  if (!additive && top.length > 0) {
    // The total of the whole slice is the metric at order level: every filter is an order
    // attribute copied onto its lines, so both facts describe the same orders (a tested
    // invariant), and the order fact is 20x smaller than the line fact.
    const [whole] = await run(
      sql<{ value: number | null }>`
      SELECT ${expression(id, "o")} AS value FROM ${fact("o")} WHERE ${where("o", filters, filters.from, filters.to)}`,
      db,
    );
    total = whole?.value ?? null;
    other = null;
    const groupable = alias === "o" || (METRICS[id] as MetricDefinition).linesGroupable !== false;
    if (restCount > 0 && groupable) {
      const [rest] = await run(
        sql<{ value: number | null }>`
        SELECT ${metricSql} AS value FROM ${fact(alias)}
        WHERE ${predicate} AND ${a}.${col} <> ALL(${top.map((row) => row.key)}::text[])`,
        db,
      );
      other = rest?.value ?? null;
    }
  }

  const labels =
    dimension === "product"
      ? await productNames(
          db,
          top.map((row) => row.key),
        )
      : null;
  const share = (value: number | null) =>
    additive && total && value !== null ? value / total : null;
  const rows: BreakdownRow[] = top.map((row) => ({
    key: row.key,
    label: labels?.get(row.key) ?? row.key,
    value: row.value,
    share: share(row.value),
    members: 1,
  }));
  if (restCount > 0) {
    rows.push({
      key: null,
      label: `Other (${restCount})`,
      value: other,
      share: share(other),
      members: restCount,
    });
  }
  return { dimension, metric: id, total, rows };
}

async function productNames(db: Db, codes: string[]): Promise<Map<string, string>> {
  if (codes.length === 0) return new Map();
  const rows = await run(
    sql<{ stock_code: string; description: string }>`
    SELECT stock_code, description FROM mart.dim_product WHERE stock_code = ANY(${codes}::text[])`,
    db,
  );
  return new Map(rows.map((row) => [row.stock_code, `${row.description} (${row.stock_code})`]));
}

// ------------------------------------------------------------------ cohorts

export interface CohortRow {
  cohort: string;
  size: number;
  cells: { offset: number; customers: number; retention: number; revenue: number }[];
}

export interface CohortResult {
  /** The last month of data is incomplete when the data ends before its last day. */
  lastMonth: { month: string; partial: boolean };
  cohorts: CohortRow[];
}

/**
 * Monthly acquisition cohorts: customers grouped by the month of their first sale order
 * (within `from`..`to`), followed through every later month of data. Country and segment
 * filters select customers (home country, current segment); customer type does not apply.
 */
export async function getCohorts(
  db: Db,
  filters: Filters,
  range: DataRange,
): Promise<CohortResult> {
  const conditions = [
    sql`c.cohort_month BETWEEN date_trunc('month', ${filters.from}::date)::date AND ${filters.to}::date`,
  ];
  if (filters.countries.length) conditions.push(sql`c.country = ANY(${filters.countries}::text[])`);
  if (filters.segments.length) conditions.push(sql`c.segment = ANY(${filters.segments}::text[])`);
  const rows = await run(
    sql<{ cohort: string; month_offset: number; customers: number; revenue: number }>`
    SELECT c.cohort_month AS cohort,
           ((extract(year FROM m.month) - extract(year FROM c.cohort_month)) * 12
             + extract(month FROM m.month) - extract(month FROM c.cohort_month))::integer AS month_offset,
           count(*)::integer AS customers,
           sum(m.amount)::float8 AS revenue
    FROM mart.dim_customer c
    JOIN mart.customer_months m USING (customer_id)
    WHERE ${sql.join(conditions, sql` AND `)}
    GROUP BY 1, 2
    ORDER BY 1, 2`,
    db,
  );

  const cohorts = new Map<string, CohortRow>();
  for (const row of rows) {
    let cohort = cohorts.get(row.cohort);
    if (!cohort) {
      // Offset 0 is the acquisition month: every member of the cohort is active in it.
      cohort = { cohort: row.cohort, size: row.month_offset === 0 ? row.customers : 0, cells: [] };
      cohorts.set(row.cohort, cohort);
    }
    cohort.cells.push({
      offset: row.month_offset,
      customers: row.customers,
      retention: cohort.size ? row.customers / cohort.size : 0,
      revenue: row.revenue,
    });
  }
  const lastMonth = `${range.maxDate.slice(0, 7)}-01`;
  const monthEnd = new Date(
    Date.UTC(Number(range.maxDate.slice(0, 4)), Number(range.maxDate.slice(5, 7)), 0),
  );
  return {
    lastMonth: { month: lastMonth, partial: range.maxDate < monthEnd.toISOString().slice(0, 10) },
    cohorts: [...cohorts.values()],
  };
}

// ------------------------------------------------------------------ RFM segments

export interface SegmentSummary {
  segment: string;
  customers: number;
  share: number;
  netRevenue: number;
  revenueShare: number;
  avgRecencyDays: number | null;
  avgFrequency: number;
  avgMonetary: number;
}

export interface SegmentResult {
  /** RFM is a snapshot: recency is measured from the day after the last date of data. */
  asOf: string;
  segments: SegmentSummary[];
  /** Customers per (recency score, frequency score) cell, for the RFM grid. */
  grid: { r: number; f: number; customers: number }[];
}

export async function getSegments(
  db: Db,
  filters: Filters,
  range: DataRange,
): Promise<SegmentResult> {
  const conditions = [sql`true`];
  if (filters.countries.length) conditions.push(sql`c.country = ANY(${filters.countries}::text[])`);
  if (filters.segments.length) conditions.push(sql`c.segment = ANY(${filters.segments}::text[])`);
  const predicate = sql.join(conditions, sql` AND `);
  const summary = await run(
    sql<{
      segment: string;
      customers: number;
      net_revenue: number;
      avg_recency: number | null;
      avg_frequency: number;
      avg_monetary: number;
    }>`
    SELECT c.segment, count(*)::integer AS customers, sum(c.net_amount)::float8 AS net_revenue,
           avg(c.recency_days)::float8 AS avg_recency, avg(c.frequency)::float8 AS avg_frequency,
           avg(c.net_amount)::float8 AS avg_monetary
    FROM mart.dim_customer c WHERE ${predicate} GROUP BY c.segment`,
    db,
  );
  const grid = await run(
    sql<{ r: number; f: number; customers: number }>`
    SELECT c.r_score AS r, c.f_score AS f, count(*)::integer AS customers
    FROM mart.dim_customer c WHERE ${predicate} AND c.r_score IS NOT NULL
    GROUP BY 1, 2 ORDER BY 1, 2`,
    db,
  );

  const customers = summary.reduce((total, row) => total + row.customers, 0);
  const revenue = summary.reduce((total, row) => total + row.net_revenue, 0);
  const order = new Map<string, number>(SEGMENTS.map((segment, index) => [segment, index]));
  return {
    asOf: range.maxDate,
    segments: summary
      .sort((a, b) => (order.get(a.segment) ?? 99) - (order.get(b.segment) ?? 99))
      .map((row) => ({
        segment: row.segment,
        customers: row.customers,
        share: customers ? row.customers / customers : 0,
        netRevenue: row.net_revenue,
        revenueShare: revenue ? row.net_revenue / revenue : 0,
        avgRecencyDays: row.avg_recency,
        avgFrequency: row.avg_frequency,
        avgMonetary: row.avg_monetary,
      })),
    grid,
  };
}

// ------------------------------------------------------------------ data quality

export interface DataQualityResult {
  run: {
    id: number;
    sourceKind: string;
    sourceName: string;
    sourceSha256: string | null;
    startedAt: string;
    finishedAt: string | null;
    rowsRead: number;
    rowsLoaded: number;
  };
  rules: { rule: string; rows: number; amount: number; share: number }[];
  samples: Record<string, Record<string, unknown>[]>;
  history: {
    id: number;
    status: string;
    sourceKind: string;
    startedAt: string;
    finishedAt: string | null;
    rowsRead: number | null;
    rowsLoaded: number | null;
    dataVersion: number | null;
  }[];
}

export async function getDataQuality(
  db: Db,
  state: DataState,
  samplesPerRule = 5,
): Promise<DataQualityResult> {
  const [current] = await db
    .selectFrom("meta.load_runs")
    .selectAll()
    .where("id", "=", state.loadRunId)
    .execute();
  if (!current) throw new NoDataError();
  const rowsRead = current.rows_read ?? 0;

  const sampleRows = await run(
    sql<Record<string, unknown> & { rule: string }>`
    SELECT rule, source_sheet AS sheet, source_row AS row, invoice_no AS invoice, stock_code AS "stockCode",
           description, quantity, unit_price::float8 AS "unitPrice", invoice_ts AS "invoiceDate",
           customer_id AS "customerId", country
    FROM (
      SELECT e.*, row_number() OVER (PARTITION BY rule ORDER BY source_sheet, source_row) AS n
      FROM mart.excluded_lines e
    ) AS numbered
    WHERE n <= ${samplesPerRule}
    ORDER BY rule, sheet, row`,
    db,
  );
  const samples: Record<string, Record<string, unknown>[]> = {};
  for (const { rule, ...line } of sampleRows) (samples[rule] ??= []).push(line);

  // Failed runs are listed by status only: their error text is for operators (logs), not readers.
  const history = await db
    .selectFrom("meta.load_runs")
    .select([
      "id",
      "status",
      "source_kind",
      "started_at",
      "finished_at",
      "rows_read",
      "rows_loaded",
      "data_version",
    ])
    .orderBy("id", "desc")
    .limit(10)
    .execute();

  const known = new Map((current.rules ?? []).map((rule) => [rule.rule, rule]));
  return {
    run: {
      id: current.id,
      sourceKind: current.source_kind,
      sourceName: current.source_kind === "uci" ? DATASET.name : current.source_name,
      sourceSha256: current.source_sha256,
      startedAt: current.started_at.toISOString(),
      finishedAt: current.finished_at?.toISOString() ?? null,
      rowsRead,
      rowsLoaded: current.rows_loaded ?? 0,
    },
    rules: [...REJECTION_RULES, "sale", "return"].map((rule) => {
      const entry = known.get(rule) ?? { rule, rows: 0, amount: 0 };
      return { ...entry, share: rowsRead ? entry.rows / rowsRead : 0 };
    }),
    samples,
    history: history.map((run) => ({
      id: run.id,
      status: run.status,
      sourceKind: run.source_kind,
      startedAt: run.started_at.toISOString(),
      finishedAt: run.finished_at?.toISOString() ?? null,
      rowsRead: run.rows_read,
      rowsLoaded: run.rows_loaded,
      dataVersion: run.data_version,
    })),
  };
}

// ------------------------------------------------------------------ meta

export interface MetaResult {
  dataVersion: number;
  publishedAt: string;
  dateRange: DataRange;
  source: {
    kind: string;
    name: string;
    citation: string | null;
    license: string | null;
    url: string | null;
  };
  countries: { name: string; orders: number }[];
  segments: readonly string[];
  customerTypes: readonly string[];
  grains: readonly string[];
  metrics: {
    id: MetricId;
    label: string;
    description: string;
    unit: string;
    higherIsBetter: boolean;
    perProduct: boolean;
  }[];
  dimensions: { id: Dimension; label: string }[];
}

export async function getMeta(db: Db, state: DataState): Promise<MetaResult> {
  const countries = await run(
    sql<{ name: string; orders: number }>`
    SELECT country AS name, count(*)::integer AS orders FROM mart.fact_orders
    GROUP BY country ORDER BY orders DESC, country`,
    db,
  );
  const run_ = await db
    .selectFrom("meta.load_runs")
    .select(["source_kind", "source_name"])
    .where("id", "=", state.loadRunId)
    .executeTakeFirst();
  const isUci = run_?.source_kind === "uci";
  return {
    dataVersion: state.dataVersion,
    publishedAt: state.publishedAt,
    dateRange: { minDate: state.minDate, maxDate: state.maxDate },
    source: {
      kind: run_?.source_kind ?? "unknown",
      name: isUci ? DATASET.name : (run_?.source_name ?? "unknown"),
      citation: isUci ? DATASET.citation : null,
      license: isUci ? DATASET.license : null,
      url: isUci ? "https://doi.org/10.24432/C5CG6D" : null,
    },
    countries,
    segments: SEGMENTS,
    customerTypes: CUSTOMER_TYPES,
    grains: GRAINS,
    metrics: METRIC_IDS.map((id) => {
      const definition = METRICS[id];
      return {
        id,
        label: definition.label,
        description: definition.description,
        unit: definition.unit,
        higherIsBetter: definition.higherIsBetter,
        perProduct: "lines" in definition,
      };
    }),
    dimensions: (Object.keys(DIMENSIONS) as Dimension[]).map((id) => ({
      id,
      label: DIMENSIONS[id].label,
    })),
  };
}
