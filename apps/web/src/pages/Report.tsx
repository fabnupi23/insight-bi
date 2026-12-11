import { useBreakdown, useKpis, useSegments, useTimeseries } from "../api/hooks";
import type { Meta, MetricId } from "../api/types";
import { DataTable } from "../charts/ChartCard";
import { LineChart } from "../charts/LineChart";
import { ErrorNotice } from "../components/Layout";
import { activeFilterCount } from "../filters/filters";
import { useFilters } from "../filters/useFilters";
import {
  formatChange,
  formatDate,
  formatInteger,
  formatMonth,
  formatPercent,
  formatRange,
  formatValue,
  humanize,
} from "../lib/format";
import { metricInfo } from "../lib/metrics";

const REPORT_METRICS: MetricId[] = [
  "net_revenue",
  "gross_revenue",
  "returns",
  "return_rate",
  "orders",
  "average_order_value",
  "units",
  "active_customers",
  "new_customers",
  "returning_share",
];

/**
 * A one-page summary of the current slice, laid out for printing (or "Save as PDF"): the
 * headline metrics against the previous year, the monthly trend, top countries and products
 * and the RFM segments. Print styles hide navigation and controls.
 */
export function Report({ meta }: { meta: Meta }) {
  const { filters } = useFilters();
  const kpis = useKpis(filters, "previous_year", REPORT_METRICS);
  const trend = useTimeseries(filters, "net_revenue", "month");
  const countries = useBreakdown(filters, "country", "net_revenue", 10);
  const products = useBreakdown(filters, "product", "net_revenue", 10);
  const segments = useSegments(filters);
  const error = kpis.error ?? trend.error ?? countries.error ?? products.error ?? segments.error;
  if (error) return <ErrorNotice error={error} />;
  if (!kpis.data || !trend.data || !countries.data || !products.data || !segments.data)
    return <p className="loading">Preparing the report…</p>;

  const filterText = [
    filters.countries.length ? `Countries: ${filters.countries.join(", ")}` : null,
    filters.segments.length ? `Segments: ${filters.segments.join(", ")}` : null,
    filters.customerTypes.length
      ? `Customer types: ${filters.customerTypes.map(humanize).join(", ")}`
      : null,
  ].filter(Boolean);

  return (
    <article className="page report">
      <header className="report-header">
        <div>
          <h1>Sales report</h1>
          <p className="subtitle">
            {formatRange(kpis.data.period.from, kpis.data.period.to)}
            {activeFilterCount(filters) > 0 && filterText.length
              ? ` · ${filterText.join(" · ")}`
              : ""}
          </p>
        </div>
        <button type="button" className="primary no-print" onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </header>

      <section>
        <h2>Headline metrics</h2>
        <DataTable
          rowKey={(row) => row.metric}
          rows={REPORT_METRICS.flatMap((id) =>
            kpis.data.values.filter((value) => value.metric === id),
          )}
          caption={
            kpis.data.comparison?.coverage === "full"
              ? `Compared with ${formatRange(kpis.data.comparison.from, kpis.data.comparison.to)}`
              : "No complete comparison period in the data (same period last year)"
          }
          columns={[
            { key: "metric", label: "Metric", render: (row) => metricInfo(meta, row.metric).label },
            {
              key: "value",
              label: "Value",
              numeric: true,
              render: (row) => formatValue(row.value, metricInfo(meta, row.metric).unit, "precise"),
            },
            {
              key: "previous",
              label: "Last year",
              numeric: true,
              render: (row) =>
                formatValue(row.previous, metricInfo(meta, row.metric).unit, "precise"),
            },
            {
              key: "change",
              label: "Change",
              numeric: true,
              render: (row) => formatChange(row.change),
            },
          ]}
        />
      </section>

      <section className="report-chart">
        <h2>Net revenue by month</h2>
        <LineChart points={trend.data.points} grain="month" unit="currency" label="Net revenue" />
        {trend.data.points.some((point) => point.partial) ? (
          <p className="footnote">
            Faded: partial months (
            {trend.data.points
              .filter((point) => point.partial)
              .map((point) => formatMonth(point.period))
              .join(", ")}
            ).
          </p>
        ) : null}
      </section>

      <div className="two-columns">
        <section>
          <h2>Top countries</h2>
          <DataTable
            rowKey={(row) => row.key ?? "other"}
            rows={countries.data.rows}
            columns={[
              { key: "label", label: "Country", render: (row) => row.label },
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
        </section>
        <section>
          <h2>Top products</h2>
          <DataTable
            rowKey={(row) => row.key ?? "other"}
            rows={products.data.rows}
            columns={[
              { key: "label", label: "Product", render: (row) => row.label },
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
        </section>
      </div>

      <section>
        <h2>Customer segments</h2>
        <DataTable
          rowKey={(row) => row.segment}
          rows={segments.data.segments}
          caption={`RFM segments as of ${formatDate(segments.data.asOf)} (dates do not apply to this snapshot)`}
          columns={[
            { key: "segment", label: "Segment", render: (row) => row.segment },
            {
              key: "customers",
              label: "Customers",
              numeric: true,
              render: (row) => formatInteger(row.customers),
            },
            {
              key: "share",
              label: "Share",
              numeric: true,
              render: (row) => formatPercent(row.share),
            },
            {
              key: "revenue",
              label: "Net revenue",
              numeric: true,
              render: (row) => formatValue(row.netRevenue, "currency"),
            },
            {
              key: "revenueShare",
              label: "Revenue share",
              numeric: true,
              render: (row) => formatPercent(row.revenueShare),
            },
          ]}
        />
      </section>

      <p className="footnote">
        Source: {meta.source.name}
        {meta.source.citation
          ? ` — ${meta.source.citation.replace(/\.?$/, ".")} Licensed ${meta.source.license}.`
          : "."}{" "}
        Dataset version {meta.dataVersion}.
      </p>
    </article>
  );
}
