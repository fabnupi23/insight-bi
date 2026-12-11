import { ApiClient } from "../api/client";
import type {
  Breakdown,
  Cohorts,
  DataQuality,
  Kpis,
  Meta,
  MetricId,
  MetricInfo,
  Segments,
  Timeseries,
} from "../api/types";

/**
 * An in-memory stand-in for /api/v1: each endpoint answers from the request's own
 * parameters (so a filter visibly changes what comes back), and every request is recorded
 * for assertions. No network, no timers.
 */

const METRICS: MetricInfo[] = [
  {
    id: "net_revenue",
    label: "Net revenue",
    description: "Sales minus returns, in pounds sterling.",
    unit: "currency",
    higherIsBetter: true,
    perProduct: true,
  },
  {
    id: "gross_revenue",
    label: "Gross revenue",
    description: "Sales before returns.",
    unit: "currency",
    higherIsBetter: true,
    perProduct: true,
  },
  {
    id: "returns",
    label: "Returns",
    description: "Value of returned goods.",
    unit: "currency",
    higherIsBetter: false,
    perProduct: true,
  },
  {
    id: "return_rate",
    label: "Return rate",
    description: "Returns as a share of gross revenue.",
    unit: "ratio",
    higherIsBetter: false,
    perProduct: true,
  },
  {
    id: "orders",
    label: "Orders",
    description: "Distinct sale invoices.",
    unit: "count",
    higherIsBetter: true,
    perProduct: true,
  },
  {
    id: "average_order_value",
    label: "Average order value",
    description: "Gross revenue per order.",
    unit: "currency",
    higherIsBetter: true,
    perProduct: false,
  },
  {
    id: "units",
    label: "Units",
    description: "Units sold.",
    unit: "count",
    higherIsBetter: true,
    perProduct: true,
  },
  {
    id: "active_customers",
    label: "Active customers",
    description: "Customers with an order.",
    unit: "count",
    higherIsBetter: true,
    perProduct: false,
  },
  {
    id: "new_customers",
    label: "New customers",
    description: "Customers placing their first order.",
    unit: "count",
    higherIsBetter: true,
    perProduct: false,
  },
  {
    id: "returning_share",
    label: "Returning-customer share",
    description: "Share of orders from returning customers.",
    unit: "ratio",
    higherIsBetter: true,
    perProduct: false,
  },
];

export const META: Meta = {
  dataVersion: 3,
  publishedAt: "2026-12-01T10:00:00.000Z",
  dateRange: { minDate: "2009-12-01", maxDate: "2011-12-09" },
  source: {
    kind: "uci",
    name: "Online Retail II",
    citation:
      "Chen, D. (2012). Online Retail II [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D",
    license: "CC BY 4.0",
    url: "https://doi.org/10.24432/C5CG6D",
  },
  countries: [
    { name: "France", orders: 300 },
    { name: "Germany", orders: 250 },
    { name: "United Kingdom", orders: 9000 },
  ],
  segments: ["Champions", "At risk", "No purchases"],
  customerTypes: ["new", "returning", "guest"],
  grains: ["day", "week", "month"],
  metrics: METRICS,
  dimensions: [
    { id: "country", label: "Country" },
    { id: "segment", label: "Segment" },
    { id: "customer_type", label: "Customer type" },
    { id: "product", label: "Product" },
  ],
};

const VALUES: Record<MetricId, [number, number]> = {
  net_revenue: [9_370_176, 9_180_000],
  gross_revenue: [9_800_000, 9_400_000],
  returns: [430_000, 220_000],
  return_rate: [0.048, 0.025],
  orders: [18_900, 19_700],
  average_order_value: [519.4, 477],
  units: [5_000_000, 4_800_000],
  active_customers: [4_261, 4_223],
  new_customers: [1_567, 3_676],
  returning_share: [0.911, 0.798],
};

function kpis(params: URLSearchParams): Kpis {
  const compare = params.get("compare") ?? "previous_period";
  const wanted = params.getAll("metric") as MetricId[];
  const ids = (wanted.length ? wanted : METRICS.map((metric) => metric.id)).toSorted();
  const comparison =
    compare === "none"
      ? null
      : {
          type: compare as "previous_period" | "previous_year",
          from: "2009-12-10",
          to: "2010-12-09",
          coverage: compare === "previous_year" ? ("partial" as const) : ("full" as const),
        };
  return {
    period: {
      from: params.get("from") ?? META.dateRange.minDate,
      to: params.get("to") ?? META.dateRange.maxDate,
    },
    comparison,
    values: ids.map((metric) => {
      const [value, previous] = VALUES[metric];
      const full = comparison?.coverage === "full";
      return {
        metric,
        value,
        previous: comparison ? previous : null,
        change: full ? value / previous - 1 : null,
      };
    }),
  };
}

function timeseries(params: URLSearchParams): Timeseries {
  const months = ["2010-12-01", "2011-01-01", "2011-02-01", "2011-03-01", "2011-12-01"];
  return {
    metric: (params.get("metric") ?? "net_revenue") as MetricId,
    grain: "month",
    period: { from: "2010-12-10", to: "2011-12-09" },
    points: months.map((period, index) => ({
      period,
      value: index === 3 ? null : 400_000 + index * 150_000,
      partial: index === 0 || index === months.length - 1,
    })),
  };
}

function breakdown(params: URLSearchParams): Breakdown {
  const dimension = params.get("dimension") as Breakdown["dimension"];
  const metric = (params.get("metric") ?? "net_revenue") as MetricId;
  const countries = params.getAll("country");
  const rows: Breakdown["rows"] =
    dimension === "customer_type"
      ? [
          { key: "returning", label: "returning", value: 7_300_000, share: 0.78, members: 1 },
          { key: "guest", label: "guest", value: 1_400_000, share: 0.15, members: 1 },
          { key: "new", label: "new", value: 615_600, share: 0.07, members: 1 },
        ]
      : dimension === "product"
        ? [
            {
              key: "85123A",
              label: "WHITE HANGING HEART T-LIGHT HOLDER",
              value: 2_100,
              share: 0.11,
              members: 1,
            },
            {
              key: "22423",
              label: "REGENCY CAKESTAND 3 TIER",
              value: 1_800,
              share: 0.09,
              members: 1,
            },
            // Order counts of the remaining products overlap: the API returns no sum for them.
            {
              key: null,
              label: "Other (4,736)",
              value: metric === "orders" ? null : 15_000,
              share: metric === "orders" ? null : 0.8,
              members: 4_736,
            },
          ]
        : (countries.length ? countries : ["United Kingdom", "France"]).map((name, index) => ({
            key: name,
            label: name,
            value: 7_900_000 / (index + 1),
            share: 0.8 / (index + 1),
            members: 1,
          }));
  if (dimension === "country" && !countries.length)
    rows.push({ key: null, label: "Other (29)", value: 309_200, share: 0.03, members: 29 });
  return {
    dimension,
    metric,
    total: 9_370_176,
    period: { from: "2010-12-10", to: "2011-12-09" },
    rows,
  };
}

const COHORTS: Cohorts = {
  period: { from: "2011-10-01", to: "2011-12-09" },
  lastMonth: { month: "2011-12-01", partial: true },
  ignoredFilters: ["customer_type"],
  cohorts: [
    {
      cohort: "2011-10-01",
      size: 221,
      cells: [
        { offset: 0, customers: 221, retention: 1, revenue: 120_000 },
        { offset: 1, customers: 60, retention: 0.27, revenue: 30_000 },
        { offset: 2, customers: 20, retention: 0.09, revenue: 9_000 },
      ],
    },
    {
      cohort: "2011-11-01",
      size: 191,
      cells: [{ offset: 0, customers: 191, retention: 1, revenue: 100_000 }],
    },
  ],
};

const SEGMENTS: Segments = {
  asOf: "2011-12-09",
  ignoredFilters: ["from", "to", "customer_type"],
  segments: [
    {
      segment: "Champions",
      customers: 796,
      share: 0.27,
      netRevenue: 5_000_000,
      revenueShare: 0.6,
      avgRecencyDays: 9.4,
      avgFrequency: 18.2,
      avgMonetary: 6_281.4,
    },
    {
      segment: "At risk",
      customers: 647,
      share: 0.22,
      netRevenue: 900_000,
      revenueShare: 0.1,
      avgRecencyDays: 160,
      avgFrequency: 4,
      avgMonetary: 1_391,
    },
    {
      segment: "No purchases",
      customers: 23,
      share: 0.01,
      netRevenue: -1_200,
      revenueShare: 0,
      avgRecencyDays: null,
      avgFrequency: 0,
      avgMonetary: -52.2,
    },
  ],
  grid: [
    { r: 5, f: 5, customers: 547 },
    { r: 1, f: 1, customers: 719 },
    { r: 3, f: 2, customers: 177 },
  ],
};

const QUALITY: DataQuality = {
  run: {
    id: 7,
    sourceKind: "uci",
    sourceName: "online_retail_II.xlsx",
    sourceSha256: "a".repeat(64),
    startedAt: "2026-12-01T09:58:41.000Z",
    finishedAt: "2026-12-01T10:00:00.000Z",
    rowsRead: 1_067_371,
    rowsLoaded: 1_021_254,
  },
  rules: [
    { rule: "sale", rows: 1_000_000, amount: 20_000_000, share: 0.937 },
    { rule: "sheet_overlap", rows: 22_523, amount: 400_000, share: 0.0211 },
    { rule: "stock_adjustment", rows: 0, amount: 0, share: 0 },
  ],
  samples: {
    sheet_overlap: [
      {
        sheet: "Year 2010-2011",
        row: 2,
        invoice: "536365",
        stockCode: "85123A",
        description: "WHITE HANGING HEART",
        quantity: 6,
        unitPrice: 2.55,
        invoiceDate: "2010-12-01 08:26",
        customerId: null,
        country: "United Kingdom",
      },
    ],
  },
  history: [
    {
      id: 7,
      status: "succeeded",
      sourceKind: "uci",
      startedAt: "2026-12-01T09:58:41.000Z",
      finishedAt: "2026-12-01T10:00:00.000Z",
      rowsRead: 1_067_371,
      rowsLoaded: 1_021_254,
      dataVersion: 3,
    },
    {
      id: 6,
      status: "failed",
      sourceKind: "fixture",
      startedAt: "2026-11-30T09:00:00.000Z",
      finishedAt: null,
      rowsRead: null,
      rowsLoaded: null,
      dataVersion: null,
    },
  ],
};

type Handler = (params: URLSearchParams) => unknown;

const HANDLERS: Record<string, Handler> = {
  "/meta": () => META,
  "/kpis": kpis,
  "/timeseries": timeseries,
  "/breakdown": breakdown,
  "/cohorts": () => COHORTS,
  "/segments": () => SEGMENTS,
  "/data-quality": () => QUALITY,
};

export interface FakeError {
  status: number;
  code?: string;
  message?: string;
}

export interface FakeApi {
  client: ApiClient;
  /** Every request made, as URLs relative to the API base. */
  requests: URL[];
  /** Requests to one endpoint, newest last. */
  calls: (path: string) => URLSearchParams[];
}

/** `failures` makes an endpoint answer with an error instead of data. */
export function createFakeApi(failures: Record<string, FakeError> = {}): FakeApi {
  const requests: URL[] = [];
  const fetchImpl: typeof fetch = (input) => {
    const url = new URL(input instanceof Request ? input.url : input, "http://insightbi.test");
    requests.push(url);
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const failure = failures[path];
    if (failure) {
      const body = failure.code
        ? JSON.stringify({ error: { code: failure.code, message: failure.message ?? "Failed" } })
        : "not json";
      return Promise.resolve(
        new Response(body, {
          status: failure.status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    const handler = HANDLERS[path];
    if (!handler)
      return Promise.resolve(
        Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 }),
      );
    return Promise.resolve(Response.json(handler(url.searchParams)));
  };
  return {
    client: new ApiClient("/api/v1", fetchImpl),
    requests,
    calls: (path) =>
      requests.filter((url) => url.pathname === `/api/v1${path}`).map((url) => url.searchParams),
  };
}
