import { useApi } from "../api/context";
import { useBreakdown, useKpis, useTimeseries } from "../api/hooks";
import type { Comparison, Grain, Meta, MetricId } from "../api/types";
import { BarList } from "../charts/BarList";
import { ChartCard, DataTable } from "../charts/ChartCard";
import { LineChart } from "../charts/LineChart";
import { SegmentedBar } from "../charts/SegmentedBar";
import { StatTile } from "../charts/StatTile";
import { ErrorNotice } from "../components/Layout";
import { apiFilters, toggle } from "../filters/filters";
import { useFilters } from "../filters/useFilters";
import { formatBucket, formatPercent, formatRange, formatValue, humanize } from "../lib/format";
import { metricInfo } from "../lib/metrics";

const COMPARISONS: { id: Comparison; label: string }[] = [
  { id: "previous_period", label: "Previous period" },
  { id: "previous_year", label: "Same period last year" },
  { id: "none", label: "No comparison" },
];
const TILE_METRICS: MetricId[] = [
  "orders",
  "average_order_value",
  "active_customers",
  "new_customers",
  "return_rate",
  "returning_share",
];
const TREND_METRICS: MetricId[] = [
  "net_revenue",
  "gross_revenue",
  "orders",
  "active_customers",
  "average_order_value",
  "return_rate",
];
/** Fixed categorical slot per customer type: the colour follows the entity, never its rank. */
const TYPE_SLOT: Record<string, number> = { new: 1, returning: 2, guest: 3 };

export function Overview({ meta }: { meta: Meta }) {
  const client = useApi();
  const { filters, setFilters, param, setParam } = useFilters();
  const comparison = param(
    "compare",
    COMPARISONS.map((item) => item.id),
    "previous_period",
  );
  const metric = param("metric", TREND_METRICS, "net_revenue");
  const grain = param<Grain>("grain", ["day", "week", "month"], "month");

  const kpis = useKpis(filters, comparison);
  const trend = useTimeseries(filters, metric, grain);
  const countries = useBreakdown(filters, "country", "net_revenue", 8);
  const types = useBreakdown(filters, "customer_type", "net_revenue", 3);
  const typeOrders = useBreakdown(filters, "customer_type", "orders", 3);

  const error = kpis.error ?? trend.error ?? countries.error ?? types.error ?? typeOrders.error;
  if (error) return <ErrorNotice error={error} />;

  const trendInfo = metricInfo(meta, metric);
  const revenue = metricInfo(meta, "net_revenue");
  const kpiOf = (id: MetricId) => kpis.data?.values.find((value) => value.metric === id);
  const net = kpiOf("net_revenue");
  const coverage = kpis.data?.comparison?.coverage;
  const partial = trend.data?.points.filter((point) => point.partial) ?? [];

  return (
    <div className="page">
      <section className="card kpis" aria-labelledby="kpi-title" aria-busy={kpis.isFetching}>
        <div className="card-header">
          <div>
            <h1 id="kpi-title">Overview</h1>
            <p className="subtitle">
              {kpis.data ? formatRange(kpis.data.period.from, kpis.data.period.to) : "…"}
              {kpis.data?.comparison && comparison !== "none"
                ? ` · compared with ${formatRange(kpis.data.comparison.from, kpis.data.comparison.to)}`
                : ""}
            </p>
          </div>
          <div className="card-actions">
            <label className="field inline">
              <span>Compare with</span>
              <select
                value={comparison}
                onChange={(event) => setParam("compare", event.target.value)}
              >
                {COMPARISONS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className={kpis.isFetching && kpis.isPlaceholderData ? "tiles busy" : "tiles"}>
          {net ? (
            <StatTile hero kpi={net} metric={revenue} comparison={comparison} coverage={coverage} />
          ) : null}
          <div className="tile-grid">
            {TILE_METRICS.map((id) => {
              const value = kpiOf(id);
              return value ? (
                <StatTile
                  key={id}
                  kpi={value}
                  metric={metricInfo(meta, id)}
                  comparison={comparison}
                  coverage={coverage}
                />
              ) : null;
            })}
          </div>
        </div>
      </section>

      <ChartCard
        title={`${trendInfo.label} by ${grain}`}
        subtitle={trendInfo.description}
        busy={trend.isFetching && trend.isPlaceholderData}
        csvHref={client.csvUrl("/timeseries", { ...apiFilters(filters), metric, grain })}
        actions={
          <>
            <label className="field inline">
              <span>Metric</span>
              <select value={metric} onChange={(event) => setParam("metric", event.target.value)}>
                {TREND_METRICS.map((id) => (
                  <option key={id} value={id}>
                    {metricInfo(meta, id).label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field inline">
              <span>Grain</span>
              <select value={grain} onChange={(event) => setParam("grain", event.target.value)}>
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
              </select>
            </label>
          </>
        }
        chart={
          trend.data ? (
            <LineChart
              points={trend.data.points}
              grain={grain}
              unit={trendInfo.unit}
              label={trendInfo.label}
            />
          ) : (
            <p className="loading">Loading…</p>
          )
        }
        table={
          trend.data ? (
            <DataTable
              rowKey={(row) => row.period}
              rows={trend.data.points}
              columns={[
                {
                  key: "period",
                  label: humanize(grain),
                  render: (row) => formatBucket(row.period, grain),
                },
                {
                  key: "value",
                  label: trendInfo.label,
                  numeric: true,
                  render: (row) => formatValue(row.value, trendInfo.unit, "precise"),
                },
                {
                  key: "partial",
                  label: "Complete",
                  render: (row) => (row.partial ? "Partial" : "Yes"),
                },
              ]}
            />
          ) : undefined
        }
        footnote={
          partial.length > 0
            ? `Faded: ${partial.map((point) => formatBucket(point.period, grain)).join(", ")} ${partial.length === 1 ? "is" : "are"} only partly inside the selected period or the data.`
            : undefined
        }
      />

      <div className="two-columns">
        <ChartCard
          title="Net revenue by country"
          subtitle="Top 8; select a country to filter every view"
          busy={countries.isFetching && countries.isPlaceholderData}
          csvHref={client.csvUrl("/breakdown", {
            ...apiFilters(filters),
            dimension: "country",
            metric: "net_revenue",
            limit: 8,
          })}
          chart={
            countries.data ? (
              <BarList
                label="Net revenue by country"
                bars={countries.data.rows.map((row) => ({
                  key: row.key ?? "__other__",
                  label: row.label,
                  value: row.value,
                  muted: row.key === null,
                  detail: `${formatPercent(row.share)} of net revenue`,
                }))}
                format={(value) => formatValue(value, "currency", "compact")}
                selected={filters.countries}
                onSelect={(country) =>
                  setFilters({ ...filters, countries: toggle(filters.countries, country) })
                }
              />
            ) : (
              <p className="loading">Loading…</p>
            )
          }
          table={
            countries.data ? (
              <DataTable
                rowKey={(row) => row.key ?? "other"}
                rows={countries.data.rows}
                columns={[
                  { key: "country", label: "Country", render: (row) => row.label },
                  {
                    key: "value",
                    label: "Net revenue",
                    numeric: true,
                    render: (row) => formatValue(row.value, "currency"),
                  },
                  {
                    key: "share",
                    label: "Share",
                    numeric: true,
                    render: (row) => formatPercent(row.share),
                  },
                ]}
              />
            ) : undefined
          }
        />
        <ChartCard
          title="Customer types"
          subtitle="New: a customer's first order · Returning: every later order · Guest: no customer id"
          busy={
            (types.isFetching && types.isPlaceholderData) ||
            (typeOrders.isFetching && typeOrders.isPlaceholderData)
          }
          chart={
            types.data && typeOrders.data ? (
              <>
                <div className="split">
                  <h3>Net revenue</h3>
                  <SegmentedBar
                    label="Net revenue by customer type"
                    format={(value) => formatValue(value, "currency", "compact")}
                    parts={meta.customerTypes.map((type) => ({
                      key: type,
                      label: humanize(type),
                      value: types.data.rows.find((row) => row.key === type)?.value ?? 0,
                      slot: TYPE_SLOT[type] ?? 8,
                    }))}
                  />
                </div>
                <div className="split">
                  <h3>Orders</h3>
                  <SegmentedBar
                    label="Orders by customer type"
                    format={(value) => formatValue(value, "count", "compact")}
                    parts={meta.customerTypes.map((type) => ({
                      key: type,
                      label: humanize(type),
                      value: typeOrders.data.rows.find((row) => row.key === type)?.value ?? 0,
                      slot: TYPE_SLOT[type] ?? 8,
                    }))}
                  />
                </div>
              </>
            ) : (
              <p className="loading">Loading…</p>
            )
          }
          table={
            types.data && typeOrders.data ? (
              <DataTable
                rowKey={(row) => row.key ?? "other"}
                rows={types.data.rows}
                columns={[
                  { key: "type", label: "Customer type", render: (row) => humanize(row.label) },
                  {
                    key: "value",
                    label: "Net revenue",
                    numeric: true,
                    render: (row) => formatValue(row.value, "currency"),
                  },
                  {
                    key: "share",
                    label: "Revenue share",
                    numeric: true,
                    render: (row) => formatPercent(row.share),
                  },
                  {
                    key: "orders",
                    label: "Orders",
                    numeric: true,
                    render: (row) =>
                      formatValue(
                        typeOrders.data.rows.find((item) => item.key === row.key)?.value ?? 0,
                        "count",
                      ),
                  },
                ]}
              />
            ) : undefined
          }
        />
      </div>
    </div>
  );
}
