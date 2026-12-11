import { useApi } from "../api/context";
import { useBreakdown } from "../api/hooks";
import type { Meta, MetricId } from "../api/types";
import { BarList } from "../charts/BarList";
import { ChartCard, DataTable } from "../charts/ChartCard";
import { ErrorNotice } from "../components/Layout";
import { apiFilters } from "../filters/filters";
import { useFilters } from "../filters/useFilters";
import { formatPercent, formatValue } from "../lib/format";
import { metricInfo } from "../lib/metrics";

/** Metrics that rank products meaningfully (ratios of tiny volumes would top any ranking). */
const PRODUCT_METRICS: MetricId[] = ["net_revenue", "units", "orders", "returns"];
const LIMITS = ["10", "20", "50"] as const;

export function Products({ meta }: { meta: Meta }) {
  const client = useApi();
  const { filters, param, setParam } = useFilters();
  const metric = param("metric", PRODUCT_METRICS, "net_revenue");
  const limit = Number(param("limit", LIMITS, "20"));
  const breakdown = useBreakdown(filters, "product", metric, limit);
  if (breakdown.error) return <ErrorNotice error={breakdown.error} />;

  const info = metricInfo(meta, metric);
  const data = breakdown.data;
  const other = data?.rows.find((row) => row.key === null);

  return (
    <div className="page">
      <h1>Products</h1>
      <ChartCard
        title={`Top ${limit} products by ${info.label.toLowerCase()}`}
        subtitle={info.description}
        busy={breakdown.isFetching && breakdown.isPlaceholderData}
        csvHref={client.csvUrl("/breakdown", {
          ...apiFilters(filters),
          dimension: "product",
          metric,
          limit,
        })}
        actions={
          <>
            <label className="field inline">
              <span>Rank by</span>
              <select value={metric} onChange={(event) => setParam("metric", event.target.value)}>
                {PRODUCT_METRICS.map((id) => (
                  <option key={id} value={id}>
                    {metricInfo(meta, id).label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field inline">
              <span>Show</span>
              <select
                value={String(limit)}
                onChange={(event) => setParam("limit", event.target.value)}
              >
                {LIMITS.map((value) => (
                  <option key={value} value={value}>
                    Top {value}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
        chart={
          data ? (
            <BarList
              label={`Products by ${info.label}`}
              bars={data.rows
                .filter((row) => row.key !== null)
                .map((row) => ({
                  key: row.key!,
                  label: row.label,
                  value: row.value,
                  detail:
                    row.share !== null
                      ? `${formatPercent(row.share)} of the total`
                      : (row.key ?? ""),
                }))}
              format={(value) => formatValue(value, info.unit, "compact")}
            />
          ) : (
            <p className="loading">Loading…</p>
          )
        }
        table={
          data ? (
            <DataTable
              rowKey={(row) => row.key ?? "other"}
              rows={data.rows}
              columns={[
                { key: "product", label: "Product", render: (row) => row.label },
                {
                  key: "value",
                  label: info.label,
                  numeric: true,
                  render: (row) =>
                    row.key === null && row.value === null
                      ? "Not additive"
                      : formatValue(row.value, info.unit),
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
        footnote={
          data ? (
            <>
              Total {info.label.toLowerCase()}:{" "}
              <strong>{formatValue(data.total, info.unit)}</strong>.{" "}
              {other
                ? other.value === null
                  ? `The other ${other.members.toLocaleString("en-GB")} products are not summed: an order often contains several products, so their order counts overlap.`
                  : `The other ${other.members.toLocaleString("en-GB")} products: ${formatValue(other.value, info.unit)}${other.share !== null ? ` (${formatPercent(other.share)})` : ""}.`
                : null}
            </>
          ) : undefined
        }
      />
    </div>
  );
}
