import { sql } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  METRIC_IDS,
  METRICS,
  type MetricDefinition,
  metricExpression,
} from "../../src/analytics/metrics.js";
import { BOM } from "../../src/http/csv.js";
import { createTestContext, type TestContext } from "../support/context.js";
import { FIXTURE } from "../support/fixture-expectations.js";

let ctx: TestContext;

beforeAll(() => {
  ctx = createTestContext();
});

afterAll(async () => {
  await ctx.close();
});

const get = (path: string) => request(ctx.app).get(`/api/v1${path}`);
const kpi = (body: { values: { metric: string; value: number | null }[] }, metric: string) =>
  body.values.find((value) => value.metric === metric)?.value;

describe("GET /health", () => {
  it("reports the database and the published version", async () => {
    const res = await request(ctx.app).get("/health").expect(200);
    expect(res.body).toMatchObject({ status: "ok", database: "ok", version: "1.0.0" });
    expect(res.body.dataVersion).toBeGreaterThan(0);
  });
});

describe("GET /meta", () => {
  it("describes the dataset and the catalog", async () => {
    const res = await get("/meta").expect(200);
    expect(res.body.dateRange).toEqual(FIXTURE.dateRange);
    expect(res.body.source).toEqual({
      kind: "fixture",
      name: "test fixture",
      citation: null,
      license: null,
      url: null,
    });
    // Orders of any type: UK 489001, 489003, 489006, 491001, 491002; France 489002,
    // C489007 (a return), 491005; Germany 491000.
    expect(res.body.countries).toEqual([
      { name: "United Kingdom", orders: 5 },
      { name: "France", orders: 3 },
      { name: "Germany", orders: 1 },
    ]);
    expect(res.body.metrics.map((metric: { id: string }) => metric.id)).toEqual(METRIC_IDS);
    expect(
      res.body.metrics.find((metric: { id: string }) => metric.id === "new_customers").perProduct,
    ).toBe(false);
    expect(res.headers["x-data-version"]).toBe(String(res.body.dataVersion));
  });
});

describe("GET /kpis", () => {
  it("computes every metric over the whole range", async () => {
    const res = await get("/kpis").expect(200);
    expect(res.body.period).toEqual({ from: "2010-12-01", to: "2011-03-05" });
    expect(res.body.comparison).toBeNull();
    for (const [metric, expected] of Object.entries(FIXTURE.kpis)) {
      expect(kpi(res.body, metric), metric).toBeCloseTo(expected, 9);
    }
  });

  it("compares with the previous period of the same length", async () => {
    // 2011-02-01..2011-03-05 is 33 days; the previous 33 days are 2010-12-30..2011-01-31.
    const res = await get(
      "/kpis?from=2011-02-01&to=2011-03-05&metric=net_revenue&compare=previous_period",
    ).expect(200);
    expect(res.body.comparison).toEqual({
      type: "previous_period",
      from: "2010-12-30",
      to: "2011-01-31",
      coverage: "full",
    });
    const [value] = res.body.values;
    expect(value.value).toBeCloseTo(53.72, 9); // 25.79 + 7.65 + 20.28
    expect(value.previous).toBeCloseTo(22.12, 9); // -3.38 + 25.50
    expect(value.change).toBeCloseTo((53.72 - 22.12) / 22.12, 9);
  });

  it("reports partial coverage without a change, and no previous values without coverage", async () => {
    const partial = await get("/kpis?from=2011-01-01&metric=orders&compare=previous_period").expect(
      200,
    );
    expect(partial.body.comparison.coverage).toBe("partial");
    expect(partial.body.values[0].previous).toBe(4); // December: 489001, 489002, 489003, 489006
    expect(partial.body.values[0].change).toBeNull();

    const none = await get("/kpis?metric=orders&compare=previous_year").expect(200);
    expect(none.body.comparison.coverage).toBe("none");
    expect(none.body.values[0]).toEqual({
      metric: "orders",
      value: 8,
      previous: null,
      change: null,
    });
  });

  it("applies country, segment and customer-type filters", async () => {
    const france = await get("/kpis?country=France&metric=net_revenue").expect(200);
    expect(kpi(france.body, "net_revenue")).toBeCloseTo(37.18, 9);

    const two = await get("/kpis?country=France&country=Germany&metric=net_revenue").expect(200);
    expect(kpi(two.body, "net_revenue")).toBeCloseTo(62.68, 9);

    const guests = await get(
      "/kpis?customer_type=guest&metric=gross_revenue&metric=active_customers",
    ).expect(200);
    expect(kpi(guests.body, "gross_revenue")).toBeCloseTo(17.85, 9); // 10.20 + 7.65
    expect(kpi(guests.body, "active_customers")).toBe(0);

    const loyal = await get("/kpis?segment=Loyal%20customers&metric=net_revenue").expect(200);
    expect(kpi(loyal.body, "net_revenue")).toBeCloseTo(107.15, 9);
  });

  it("returns zero for additive metrics and null for ratios on an empty slice", async () => {
    const res = await get(
      "/kpis?country=Atlantis&metric=net_revenue&metric=average_order_value",
    ).expect(200);
    expect(kpi(res.body, "net_revenue")).toBe(0);
    expect(kpi(res.body, "average_order_value")).toBeNull();
  });

  it("clamps the range to the data", async () => {
    const res = await get("/kpis?from=2000-01-01&to=2030-12-31&metric=orders").expect(200);
    expect(res.body.period).toEqual({ from: "2010-12-01", to: "2011-03-05" });
  });
});

describe("GET /timeseries", () => {
  it("returns every month with partial buckets flagged", async () => {
    const res = await get("/timeseries?grain=month").expect(200);
    expect(res.body.points).toHaveLength(FIXTURE.months.length);
    res.body.points.forEach(
      (point: { period: string; value: number; partial: boolean }, index: number) => {
        const expected = FIXTURE.months[index]!;
        expect(point.period).toBe(expected.period);
        expect(point.value).toBeCloseTo(expected.value, 9);
        expect(point.partial).toBe(expected.partial);
      },
    );
  });

  it("fills empty days with zero and marks a cut-off first week", async () => {
    const days = await get(
      "/timeseries?grain=day&from=2010-12-01&to=2010-12-04&metric=orders",
    ).expect(200);
    expect(days.body.points.map((point: { value: number }) => point.value)).toEqual([1, 0, 1, 0]);

    // 2010-12-01 is a Wednesday: its ISO week starts on Monday 29 November.
    const weeks = await get("/timeseries?grain=week&to=2010-12-12&metric=orders").expect(200);
    expect(weeks.body.points).toEqual([
      { period: "2010-11-29", value: 3, partial: true },
      { period: "2010-12-06", value: 1, partial: false },
    ]);
  });

  it("downloads as CSV", async () => {
    const res = await get("/timeseries?grain=month&format=csv").expect(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv/);
    expect(res.headers["content-disposition"]).toContain(
      "insightbi-net_revenue-by-month-2010-12-01_2011-03-05.csv",
    );
    expect(res.text.split("\r\n")[1]).toBe("2010-12-01,111.84,false");
  });
});

describe("GET /breakdown", () => {
  it("ranks members and aggregates the rest into Other", async () => {
    const res = await get("/breakdown?dimension=country&limit=2").expect(200);
    expect(res.body.total).toBeCloseTo(187.68, 9);
    const rows = res.body.rows.map(
      (row: { key: string | null; label: string; value: number; members: number }) => [
        row.key,
        row.label,
        Number(row.value.toFixed(2)),
        row.members,
      ],
    );
    expect(rows).toEqual([
      ["United Kingdom", "United Kingdom", FIXTURE.countries["United Kingdom"], 1],
      ["France", "France", FIXTURE.countries.France, 1],
      [null, "Other (1)", FIXTURE.countries.Germany, 1],
    ]);
    expect(res.body.rows[0].share).toBeCloseTo(125 / 187.68, 9);
  });

  it("labels products and consolidates their lines", async () => {
    const res = await get("/breakdown?dimension=product&metric=units").expect(200);
    expect(
      res.body.rows.map((row: { label: string; value: number }) => [row.label, row.value]),
    ).toEqual([
      ["ASSORTED COLOUR BIRD ORNAMENT (84879)", FIXTURE.products["84879"].units],
      ["WHITE HANGING HEART T-LIGHT HOLDER (85123A)", FIXTURE.products["85123A"].units],
      ["REGENCY CAKESTAND 3 TIER (22423)", FIXTURE.products["22423"].units],
    ]);
    expect(res.body.total).toBe(FIXTURE.kpis.units);
  });

  it("does not sum order counts across products", async () => {
    const res = await get("/breakdown?dimension=product&metric=orders&limit=1").expect(200);
    // 84879 and 85123A tie on 4 orders; ties are broken by key.
    expect(res.body.rows[0]).toMatchObject({ key: "84879", value: 4, share: null });
    expect(res.body.rows[1]).toMatchObject({
      key: null,
      label: "Other (2)",
      value: null,
      members: 2,
    });
    expect(res.body.total).toBe(FIXTURE.kpis.orders);
  });

  it("recomputes ratios for Other and the total instead of summing them", async () => {
    const res = await get("/breakdown?dimension=country&metric=return_rate&limit=1").expect(200);
    expect(res.body.rows[0].key).toBe("France");
    expect(res.body.rows[0].value).toBeCloseTo(3.38 / 40.56, 9);
    expect(res.body.rows[1].value).toBe(0);
    expect(res.body.total).toBeCloseTo(FIXTURE.kpis.return_rate, 9);
  });

  it("rejects metrics that are not defined per product", async () => {
    const res = await get("/breakdown?dimension=product&metric=new_customers").expect(400);
    expect(res.body.error.details).toEqual([
      { path: "metric", message: "not defined per product" },
    ]);
  });

  it("downloads as CSV with a byte-order mark", async () => {
    const res = await get("/breakdown?dimension=segment&format=csv").expect(200);
    expect(res.text.startsWith(BOM)).toBe(true);
    const lines = res.text.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe("segment,label,net_revenue,share,members");
    // Loyal 107.15, Potential loyalists 37.18, Hibernating 25.50, Guest 10.20 + 7.65.
    expect(lines.slice(1).map((line) => line.split(",").slice(0, 3).join(","))).toEqual([
      "Loyal customers,Loyal customers,107.15",
      "Potential loyalists,Potential loyalists,37.18",
      "Hibernating,Hibernating,25.5",
      "Guest,Guest,17.85",
    ]);
  });
});

describe("GET /cohorts", () => {
  it("builds the cohort matrix by hand-checked values", async () => {
    const res = await get("/cohorts").expect(200);
    expect(res.body.lastMonth).toEqual({ month: "2011-03-01", partial: true });
    expect(res.body.ignoredFilters).toEqual([]);
    expect(res.body.cohorts).toHaveLength(FIXTURE.cohorts.length);
    res.body.cohorts.forEach(
      (cohort: { cohort: string; size: number; cells: { revenue: number }[] }, index: number) => {
        const expected = FIXTURE.cohorts[index]!;
        expect(cohort.cohort).toBe(expected.cohort);
        expect(cohort.size).toBe(expected.size);
        expect(
          cohort.cells.map((cell) => ({ ...cell, revenue: Number(cell.revenue.toFixed(2)) })),
        ).toEqual(expected.cells);
      },
    );
  });

  it("filters customers by home country and reports filters that do not apply", async () => {
    const res = await get("/cohorts?country=Germany&customer_type=new").expect(200);
    expect(res.body.cohorts.map((cohort: { cohort: string }) => cohort.cohort)).toEqual([
      "2011-01-01",
    ]);
    expect(res.body.ignoredFilters).toEqual(["customer_type"]);
  });

  it("exports one row per cohort and month", async () => {
    const res = await get("/cohorts?format=csv").expect(200);
    expect(res.text.trim().split("\r\n")).toHaveLength(1 + 4);
  });
});

describe("GET /segments", () => {
  it("summarizes RFM segments and the score grid", async () => {
    const res = await get("/segments").expect(200);
    expect(res.body.asOf).toBe("2011-03-05");
    expect(
      res.body.segments.map(
        (segment: { segment: string; customers: number; netRevenue: number }) => [
          segment.segment,
          segment.customers,
          segment.netRevenue,
        ],
      ),
    ).toEqual([
      ["Loyal customers", 1, 107.15],
      ["Potential loyalists", 1, 37.18],
      ["Hibernating", 1, 25.5],
    ]);
    expect(res.body.grid).toEqual([
      { r: 1, f: 1, customers: 1 },
      { r: 3, f: 5, customers: 1 },
      { r: 5, f: 3, customers: 1 },
    ]);
    expect(res.body.ignoredFilters).toEqual([]);
  });

  it("reports that dates do not apply to the snapshot", async () => {
    const res = await get("/segments?from=2011-01-01&country=France&format=json").expect(200);
    expect(res.body.segments).toHaveLength(1);
    expect(res.body.ignoredFilters).toEqual(["from", "to"]);
    const csv = await get("/segments?format=csv").expect(200);
    expect(csv.text).toContain("Loyal customers,1,");
  });
});

describe("GET /data-quality", () => {
  it("reports the published load with rule counts and samples", async () => {
    const res = await get("/data-quality").expect(200);
    expect(res.body.run).toMatchObject({
      sourceKind: "fixture",
      rowsRead: FIXTURE.rowsRead,
      rowsLoaded: FIXTURE.rowsLoaded,
    });
    expect(
      res.body.rules.map(({ rule, rows }: { rule: string; rows: number }) => ({ rule, rows })),
    ).toEqual(FIXTURE.rules.map(({ rule, rows }) => ({ rule, rows })));
    expect(res.body.rules[0].share).toBeCloseTo(1 / 20, 9);
    expect(res.body.samples.unparseable).toEqual([
      expect.objectContaining({
        invoice: "491004",
        quantity: null,
        unitPrice: 1.69,
        country: "France",
      }),
    ]);
    expect(res.body.history[0]).not.toHaveProperty("error");
  });
});

describe("caching and validation", () => {
  it("answers 304 to a matching If-None-Match", async () => {
    const first = await get("/kpis?metric=orders").expect(200);
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^W\/"/);
    await get("/kpis?metric=orders").set("If-None-Match", etag).expect(304);
    // Parameter order does not change the key.
    const a = await get("/kpis?country=France&country=Germany");
    const b = await get("/kpis?country=Germany&country=France");
    expect(a.headers.etag).toBe(b.headers.etag);
  });

  it("rejects unknown parameters, bad dates and inverted ranges", async () => {
    expect((await get("/kpis?colour=red").expect(400)).body.error.code).toBe("validation_error");
    expect((await get("/kpis?from=2011-02-30").expect(400)).body.error.details[0].path).toBe(
      "from",
    );
    await get("/kpis?from=2011-03-01&to=2011-01-01").expect(400);
    await get("/kpis?from=2020-01-01").expect(400);
    await get("/breakdown").expect(400);
    await get("/timeseries?grain=year").expect(400);
  });

  it("returns 404 for unknown routes", async () => {
    expect((await get("/nope").expect(404)).body.error.code).toBe("not_found");
  });

  it("serves the OpenAPI document", async () => {
    const res = await request(ctx.app).get("/api/openapi.json").expect(200);
    expect(Object.keys(res.body.paths)).toEqual([
      "/meta",
      "/kpis",
      "/timeseries",
      "/breakdown",
      "/cohorts",
      "/segments",
      "/data-quality",
    ]);
  });
});

describe("rate limiting", () => {
  it("answers 429 past the limit", async () => {
    const limited = createTestContext({ rateLimit: 2 });
    try {
      await request(limited.app).get("/api/v1/meta").expect(200);
      await request(limited.app).get("/api/v1/meta").expect(200);
      const res = await request(limited.app).get("/api/v1/meta").expect(429);
      expect(res.body.error.code).toBe("rate_limited");
    } finally {
      await limited.close();
    }
  });
});

describe("no published data", () => {
  it("answers 503 no_data until a dataset is published", async () => {
    const saved = await ctx.pool.query("SELECT * FROM meta.data_state");
    await ctx.pool.query("DELETE FROM meta.data_state");
    try {
      const res = await get("/kpis").expect(503);
      expect(res.body.error.code).toBe("no_data");
      const health = await request(ctx.app).get("/health").expect(200);
      expect(health.body.dataVersion).toBeNull();
    } finally {
      const row = saved.rows[0];
      await ctx.pool.query("INSERT INTO meta.data_state VALUES ($1, $2, $3, $4)", [
        row.singleton,
        row.data_version,
        row.load_run_id,
        row.published_at,
      ]);
    }
  });
});

describe("metric registry invariant", () => {
  // Breakdown totals for line-level metrics are read from the order fact: valid only if both
  // facts agree for every metric that is defined on both and meaningful for a group.
  const comparable = METRIC_IDS.filter((id) => {
    const definition: MetricDefinition = METRICS[id];
    return definition.lines !== undefined && definition.linesGroupable !== false;
  });

  it.each(comparable)("%s is the same over the order and the line fact", async (id) => {
    for (const where of [
      sql`true`,
      sql`country = 'France'`,
      sql`customer_type = 'guest'`,
      sql`date_key < '2011-01-15'`,
    ]) {
      const result = await sql<{ orders: number | null; lines: number | null }>`
        SELECT (SELECT ${sql.raw(metricExpression(id, "orders"))} FROM mart.fact_orders o WHERE ${where}) AS orders,
               (SELECT ${sql.raw(metricExpression(id, "lines"))} FROM mart.fact_sales s WHERE ${where}) AS lines`.execute(
        ctx.db,
      );
      const row = result.rows[0]!;
      if (row.orders === null) expect(row.lines).toBeNull();
      else expect(row.lines).toBeCloseTo(row.orders, 9);
    }
  });
});
