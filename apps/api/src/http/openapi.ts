import { CUSTOMER_TYPES, DIMENSION_IDS, GRAINS, SEGMENTS } from "../analytics/catalog.js";
import { COMPARISONS } from "../analytics/filters.js";
import { METRIC_IDS } from "../analytics/metrics.js";

type Schema = Record<string, unknown>;

const query = (name: string, schema: Schema, description: string, required = false) => ({
  name,
  in: "query",
  required,
  description,
  schema,
});
const repeated = (name: string, items: Schema, description: string) => ({
  ...query(
    name,
    { type: "array", items },
    `${description} Repeat the parameter for several values.`,
  ),
  style: "form",
  explode: true,
});
const date = { type: "string", format: "date" };
const json = (schema: Schema) => ({ "application/json": { schema } });
const ok = (description: string, csv = false) => ({
  description,
  headers: {
    ETag: {
      description: "Weak validator of (endpoint, parameters, data version)",
      schema: { type: "string" },
    },
    "X-Data-Version": {
      description: "Version of the published dataset",
      schema: { type: "integer" },
    },
  },
  content: {
    ...json({ type: "object" }),
    ...(csv ? { "text/csv": { schema: { type: "string" } } } : {}),
  },
});
const error = (description: string) => ({
  description,
  content: json({ $ref: "#/components/schemas/Error" }),
});
const errors = {
  "304": { description: "Not modified (If-None-Match matched the ETag)" },
  "400": error("Invalid parameter (unknown parameters are rejected too)"),
  "429": error("Rate limit exceeded"),
  "503": error("No dataset loaded yet (`no_data`) or query timeout (`query_timeout`)"),
};

const filters = [
  query(
    "from",
    date,
    "First day (inclusive). Defaults to the first day of data; clamped to the data.",
  ),
  query("to", date, "Last day (inclusive). Defaults to the last day of data; clamped to the data."),
  repeated("country", { type: "string", maxLength: 64 }, "Only orders shipped to these countries."),
  repeated("segment", { type: "string", enum: SEGMENTS }, "Only customers in these RFM segments."),
  repeated(
    "customer_type",
    { type: "string", enum: CUSTOMER_TYPES },
    "Only new, returning or guest orders.",
  ),
];
const metric = query(
  "metric",
  { type: "string", enum: METRIC_IDS, default: "net_revenue" },
  "Metric id (see /meta).",
);
const format = query(
  "format",
  { type: "string", enum: ["json", "csv"], default: "json" },
  "`csv` downloads the result.",
);

export function buildOpenApiDocument(version: string): Schema {
  return {
    openapi: "3.1.0",
    info: {
      title: "InsightBI API",
      version,
      description:
        "Read-only aggregation API over the published retail dataset. Every endpoint is a GET, " +
        "answers from the star schema built by the ingestion pipeline, and supports conditional " +
        "requests (ETag / If-None-Match). Amounts are in pounds sterling.",
      license: { name: "MIT", identifier: "MIT" },
    },
    servers: [{ url: "/api/v1" }],
    paths: {
      "/meta": {
        get: {
          summary:
            "Dataset version, date range, source attribution and the catalog of metrics, dimensions and filter values",
          responses: { "200": ok("Metadata"), ...errors },
        },
      },
      "/kpis": {
        get: {
          summary:
            "Headline metrics for a period, optionally compared with the previous period or year",
          parameters: [
            ...filters,
            repeated(
              "metric",
              { type: "string", enum: METRIC_IDS },
              "Metrics to compute (default: all).",
            ),
            query(
              "compare",
              { type: "string", enum: COMPARISONS, default: "none" },
              "Comparison period.",
            ),
          ],
          responses: { "200": ok("Values, comparison values and relative changes"), ...errors },
        },
      },
      "/timeseries": {
        get: {
          summary:
            "One metric over time; empty buckets are returned (not skipped), partial buckets are flagged",
          parameters: [
            ...filters,
            metric,
            query("grain", { type: "string", enum: GRAINS, default: "month" }, "Bucket size."),
            format,
          ],
          responses: { "200": ok("Points", true), ...errors },
        },
      },
      "/breakdown": {
        get: {
          summary:
            "Top members of a dimension by a metric, plus an aggregated Other row and the total",
          parameters: [
            ...filters,
            query(
              "dimension",
              { type: "string", enum: DIMENSION_IDS },
              "Dimension to break down by.",
              true,
            ),
            metric,
            query(
              "limit",
              { type: "integer", minimum: 1, maximum: 50, default: 10 },
              "Rows before Other.",
            ),
            format,
          ],
          responses: { "200": ok("Rows", true), ...errors },
        },
      },
      "/cohorts": {
        get: {
          summary:
            "Monthly acquisition cohorts and their retention; from/to select the acquisition months",
          parameters: [...filters, format],
          responses: { "200": ok("Cohort matrix", true), ...errors },
        },
      },
      "/segments": {
        get: {
          summary:
            "RFM segments (snapshot at the end of the data) and the recency x frequency grid",
          parameters: [...filters, format],
          responses: { "200": ok("Segments", true), ...errors },
        },
      },
      "/data-quality": {
        get: {
          summary:
            "Rows read, rejected per quality rule (with samples) and accepted, for the published load",
          responses: { "200": ok("Quality report"), ...errors },
        },
      },
    },
    components: {
      schemas: {
        Error: {
          type: "object",
          properties: {
            error: {
              type: "object",
              required: ["code", "message", "requestId"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                requestId: { type: "string" },
                details: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { path: { type: "string" }, message: { type: "string" } },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}
