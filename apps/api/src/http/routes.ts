import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { DIMENSION_IDS, GRAINS } from "../analytics/catalog.js";
import { COMPARISONS, filterSchema, list, resolveFilters } from "../analytics/filters.js";
import { METRIC_IDS } from "../analytics/metrics.js";
import {
  type BreakdownResult,
  type CohortResult,
  type DataState,
  getBreakdown,
  getCohorts,
  getDataQuality,
  getDataState,
  getKpis,
  getMeta,
  getSegments,
  getTimeseries,
  type SegmentResult,
  type TimeseriesPoint,
} from "../analytics/queries.js";
import type { Db } from "../db/database.js";
import { parse } from "../lib/validation.js";
import { etagFor, type LruCache, matchesEtag, stableStringify } from "./cache.js";
import { type CsvCell, toCsv } from "./csv.js";

const format = z.enum(["json", "csv"]).default("json");
const metricId = z.enum(METRIC_IDS);

// Strict: an unknown or misspelled parameter is an error, not a silently unfiltered answer.
export const schemas = {
  meta: z.strictObject({}),
  kpis: filterSchema
    .extend({
      metric: list(metricId, METRIC_IDS.length).optional(),
      compare: z.enum(COMPARISONS).default("none"),
    })
    .strict(),
  timeseries: filterSchema
    .extend({
      metric: metricId.default("net_revenue"),
      grain: z.enum(GRAINS).default("month"),
      format,
    })
    .strict(),
  breakdown: filterSchema
    .extend({
      dimension: z.enum(DIMENSION_IDS),
      metric: metricId.default("net_revenue"),
      limit: z.coerce.number().int().min(1).max(50).default(10),
      format,
    })
    .strict(),
  cohorts: filterSchema.extend({ format }).strict(),
  segments: filterSchema.extend({ format }).strict(),
  dataQuality: z.strictObject({}),
};

interface Csv {
  filename: string;
  header: string[];
  rows: CsvCell[][];
}

interface Endpoint<S extends z.ZodType, R> {
  schema: S;
  compute: (params: z.infer<S>, state: DataState) => Promise<R>;
  csv?: (result: R, params: z.infer<S>) => Csv;
}

/**
 * Wraps a read endpoint with validation and HTTP caching. Every response carries a weak
 * ETag derived from (endpoint, normalized parameters, data version): a client revalidating
 * an unchanged view gets a 304 without any query running, and the server keeps recent
 * results in an LRU cache keyed the same way. Publishing a dataset changes the version, so
 * nothing is ever served stale.
 */
function endpoint<S extends z.ZodType, R>(
  db: Db,
  cache: LruCache<unknown>,
  name: string,
  spec: Endpoint<S, R>,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const params = parse(spec.schema, req.query);
    const state = await getDataState(db);
    const key = `${name}|${state.dataVersion}|${stableStringify(params)}`;
    const etag = etagFor(key);
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Data-Version", String(state.dataVersion));
    if (matchesEtag(req.get("if-none-match"), etag)) {
      res.status(304).end();
      return;
    }
    let result = cache.get(key) as R | undefined;
    if (result === undefined) {
      result = await spec.compute(params, state);
      cache.set(key, result);
    }
    if (spec.csv && (params as { format?: string }).format === "csv") {
      const csv = spec.csv(result, params);
      res.type("text/csv; charset=utf-8");
      res.attachment(`insightbi-${csv.filename}.csv`);
      res.send(toCsv(csv.header, csv.rows));
      return;
    }
    res.json(result);
  };
}

const range = (state: DataState) => ({ minDate: state.minDate, maxDate: state.maxDate });

export function analyticsRouter(db: Db, cache: LruCache<unknown>): Router {
  const router = Router();

  router.get(
    "/meta",
    endpoint(db, cache, "meta", {
      schema: schemas.meta,
      compute: (_params, state) => getMeta(db, state),
    }),
  );

  router.get(
    "/kpis",
    endpoint(db, cache, "kpis", {
      schema: schemas.kpis,
      compute: (params, state) =>
        getKpis(
          db,
          resolveFilters(params, range(state)),
          range(state),
          params.metric ?? METRIC_IDS,
          params.compare,
        ),
    }),
  );

  router.get(
    "/timeseries",
    endpoint(db, cache, "timeseries", {
      schema: schemas.timeseries,
      compute: async (params, state) => {
        const filters = resolveFilters(params, range(state));
        const points = await getTimeseries(db, filters, params.metric, params.grain);
        return {
          metric: params.metric,
          grain: params.grain,
          period: { from: filters.from, to: filters.to },
          points,
        };
      },
      csv: (result: {
        metric: string;
        grain: string;
        period: { from: string; to: string };
        points: TimeseriesPoint[];
      }) => ({
        filename: `${result.metric}-by-${result.grain}-${result.period.from}_${result.period.to}`,
        header: ["period", result.metric, "partial"],
        rows: result.points.map((point) => [point.period, point.value, point.partial]),
      }),
    }),
  );

  router.get(
    "/breakdown",
    endpoint(db, cache, "breakdown", {
      schema: schemas.breakdown,
      compute: async (params, state) => {
        const filters = resolveFilters(params, range(state));
        const result = await getBreakdown(
          db,
          filters,
          params.dimension,
          params.metric,
          params.limit,
        );
        return { ...result, period: { from: filters.from, to: filters.to } };
      },
      csv: (result: BreakdownResult & { period: { from: string; to: string } }) => ({
        filename: `${result.metric}-by-${result.dimension}-${result.period.from}_${result.period.to}`,
        header: [result.dimension, "label", result.metric, "share", "members"],
        rows: result.rows.map((row) => [
          row.key ?? "Other",
          row.label,
          row.value,
          row.share,
          row.members,
        ]),
      }),
    }),
  );

  router.get(
    "/cohorts",
    endpoint(db, cache, "cohorts", {
      schema: schemas.cohorts,
      compute: async (params, state) => {
        const filters = resolveFilters(params, range(state));
        const result = await getCohorts(db, filters, range(state));
        return {
          ...result,
          period: { from: filters.from, to: filters.to },
          ignoredFilters: params.customer_type ? ["customer_type"] : [],
        };
      },
      csv: (result: CohortResult & { period: { from: string; to: string } }) => ({
        filename: `cohorts-${result.period.from}_${result.period.to}`,
        header: [
          "cohort",
          "cohort_size",
          "month_offset",
          "active_customers",
          "retention",
          "net_revenue",
        ],
        rows: result.cohorts.flatMap((cohort) =>
          cohort.cells.map((cell) => [
            cohort.cohort,
            cohort.size,
            cell.offset,
            cell.customers,
            cell.retention,
            cell.revenue,
          ]),
        ),
      }),
    }),
  );

  router.get(
    "/segments",
    endpoint(db, cache, "segments", {
      schema: schemas.segments,
      compute: async (params, state) => {
        const filters = resolveFilters(params, range(state));
        const result = await getSegments(db, filters, range(state));
        // RFM is a snapshot over the whole history: dates and customer type do not apply.
        const ignored = [
          ...(params.from || params.to ? ["from", "to"] : []),
          ...(params.customer_type ? ["customer_type"] : []),
        ];
        return { ...result, ignoredFilters: ignored };
      },
      csv: (result: SegmentResult) => ({
        filename: `rfm-segments-${result.asOf}`,
        header: [
          "segment",
          "customers",
          "customer_share",
          "net_revenue",
          "revenue_share",
          "avg_recency_days",
          "avg_orders",
          "avg_net_revenue",
        ],
        rows: result.segments.map((s) => [
          s.segment,
          s.customers,
          s.share,
          s.netRevenue,
          s.revenueShare,
          s.avgRecencyDays,
          s.avgFrequency,
          s.avgMonetary,
        ]),
      }),
    }),
  );

  router.get(
    "/data-quality",
    endpoint(db, cache, "data-quality", {
      schema: schemas.dataQuality,
      compute: (_params, state) => getDataQuality(db, state),
    }),
  );

  return router;
}
