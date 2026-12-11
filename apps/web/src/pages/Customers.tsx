import { useApi } from "../api/context";
import { useCohorts, useSegments } from "../api/hooks";
import type { Cohorts, Meta, Segments } from "../api/types";
import { BarList } from "../charts/BarList";
import { ChartCard, DataTable } from "../charts/ChartCard";
import { type HeatCell, Heatmap } from "../charts/Heatmap";
import { ErrorNotice } from "../components/Layout";
import { apiFilters, toggle } from "../filters/filters";
import { useFilters } from "../filters/useFilters";
import { formatDate, formatInteger, formatMonth, formatPercent, formatValue } from "../lib/format";

const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
  Number(to.slice(5, 7)) -
  Number(from.slice(5, 7));

/** Retention matrix: one row per acquisition month, one column per month since then. */
function cohortCells(data: Cohorts): { rows: string[]; cols: string[]; cells: HeatCell[] } {
  const rows = data.cohorts.map(
    (cohort) => `${formatMonth(cohort.cohort)} (${formatInteger(cohort.size)})`,
  );
  const lastOffset = Math.max(
    0,
    ...data.cohorts.map((cohort) => monthsBetween(cohort.cohort, data.lastMonth.month)),
  );
  const cols = Array.from({ length: lastOffset + 1 }, (_, offset) =>
    offset === 0 ? "M0" : `+${offset}`,
  );
  const cells = data.cohorts.flatMap((cohort, row) =>
    cohort.cells.map((cell) => {
      const partial =
        data.lastMonth.partial &&
        monthsBetween(cohort.cohort, data.lastMonth.month) === cell.offset;
      return {
        row,
        col: cell.offset,
        intensity: cell.retention,
        tooltip: [
          `${formatPercent(cell.retention)} active`,
          `${formatInteger(cell.customers)} of ${formatInteger(cohort.size)} customers from ${formatMonth(cohort.cohort)}`,
          `Month +${cell.offset}: ${formatValue(cell.revenue, "currency")} net revenue`,
          ...(partial ? ["Partial month: the data ends before its last day"] : []),
        ],
      } satisfies HeatCell;
    }),
  );
  return { rows, cols, cells };
}

/** Recency x frequency grid: where the customer base sits on the two RFM axes. */
function rfmCells(data: Segments): HeatCell[] {
  const max = Math.max(1, ...data.grid.map((cell) => cell.customers));
  return data.grid.map((cell) => ({
    row: 5 - cell.f, // frequency 5 at the top
    col: cell.r - 1,
    intensity: cell.customers / max,
    text: formatInteger(cell.customers),
    tooltip: [
      `${formatInteger(cell.customers)} customers`,
      `Recency score ${cell.r}, frequency score ${cell.f}`,
    ],
  }));
}

function IgnoredFilters({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const readable = names.map((name) =>
    name === "customer_type" ? "customer type" : name === "from" || name === "to" ? "dates" : name,
  );
  return <p className="ignored">Not applied here: {[...new Set(readable)].join(", ")}.</p>;
}

export function Customers({ meta }: { meta: Meta }) {
  const client = useApi();
  const { filters, setFilters } = useFilters();
  const cohorts = useCohorts(filters);
  const segments = useSegments(filters);
  const error = cohorts.error ?? segments.error;
  if (error) return <ErrorNotice error={error} />;

  const matrix = cohorts.data ? cohortCells(cohorts.data) : null;

  return (
    <div className="page">
      <h1>Customers</h1>
      <ChartCard
        title="Monthly cohort retention"
        subtitle={
          <>
            Share of each month&apos;s new customers who ordered again in later months. Rows are
            acquisition months in the selected period, with cohort size; <strong>M0</strong> is the
            acquisition month.
          </>
        }
        busy={cohorts.isFetching && cohorts.isPlaceholderData}
        csvHref={client.csvUrl("/cohorts", apiFilters(filters))}
        chart={
          matrix ? (
            <>
              <IgnoredFilters names={cohorts.data?.ignoredFilters ?? []} />
              <Heatmap
                label="Cohort retention"
                rows={matrix.rows}
                cols={matrix.cols}
                cells={matrix.cells}
                rowHeader="acquisition month"
                colHeader="months since acquisition"
                scale={["0%", "100% retained"]}
              />
            </>
          ) : (
            <p className="loading">Loading…</p>
          )
        }
        table={
          cohorts.data ? (
            <DataTable
              rowKey={(row) => `${row.cohort}:${row.offset}`}
              rows={cohorts.data.cohorts.flatMap((cohort) =>
                cohort.cells.map((cell) => ({ ...cell, cohort: cohort.cohort, size: cohort.size })),
              )}
              columns={[
                { key: "cohort", label: "Cohort", render: (row) => formatMonth(row.cohort) },
                {
                  key: "size",
                  label: "Size",
                  numeric: true,
                  render: (row) => formatInteger(row.size),
                },
                { key: "offset", label: "Month", numeric: true, render: (row) => `+${row.offset}` },
                {
                  key: "customers",
                  label: "Active",
                  numeric: true,
                  render: (row) => formatInteger(row.customers),
                },
                {
                  key: "retention",
                  label: "Retention",
                  numeric: true,
                  render: (row) => formatPercent(row.retention),
                },
                {
                  key: "revenue",
                  label: "Net revenue",
                  numeric: true,
                  render: (row) => formatValue(row.revenue, "currency"),
                },
              ]}
            />
          ) : undefined
        }
        footnote={
          cohorts.data?.lastMonth.partial
            ? `${formatMonth(cohorts.data.lastMonth.month)} is a partial month (the data ends early), so its column understates retention. The first months of data overstate "new" customers: earlier history is not in the dataset.`
            : undefined
        }
      />

      <div className="two-columns">
        <ChartCard
          title="Customers by RFM segment"
          subtitle={
            segments.data
              ? `Recency, frequency and monetary scores as of ${formatDate(segments.data.asOf)}; select one to filter`
              : undefined
          }
          busy={segments.isFetching && segments.isPlaceholderData}
          csvHref={client.csvUrl("/segments", {
            country: filters.countries,
            segment: filters.segments,
          })}
          chart={
            segments.data ? (
              <>
                <IgnoredFilters names={segments.data.ignoredFilters} />
                <BarList
                  label="Customers by RFM segment"
                  bars={segments.data.segments.map((segment) => ({
                    key: segment.segment,
                    label: segment.segment,
                    value: segment.customers,
                    detail: `${formatPercent(segment.share)} of customers · ${formatPercent(segment.revenueShare)} of net revenue`,
                  }))}
                  format={(value) => (value === null ? "–" : formatInteger(value))}
                  selected={filters.segments}
                  onSelect={(segment) =>
                    setFilters({ ...filters, segments: toggle(filters.segments, segment) })
                  }
                />
              </>
            ) : (
              <p className="loading">Loading…</p>
            )
          }
          table={
            segments.data ? (
              <DataTable
                rowKey={(row) => row.segment}
                rows={segments.data.segments}
                columns={[
                  { key: "segment", label: "Segment", render: (row) => row.segment },
                  {
                    key: "customers",
                    label: "Customers",
                    numeric: true,
                    render: (row) => formatInteger(row.customers),
                  },
                  {
                    key: "revenueShare",
                    label: "Revenue share",
                    numeric: true,
                    render: (row) => formatPercent(row.revenueShare),
                  },
                  {
                    key: "recency",
                    label: "Avg days since last order",
                    numeric: true,
                    render: (row) => formatValue(row.avgRecencyDays, "count"),
                  },
                  {
                    key: "frequency",
                    label: "Avg orders",
                    numeric: true,
                    render: (row) => formatValue(row.avgFrequency, "count"),
                  },
                  {
                    key: "monetary",
                    label: "Avg net revenue",
                    numeric: true,
                    render: (row) => formatValue(row.avgMonetary, "currency"),
                  },
                ]}
              />
            ) : undefined
          }
          footnote={
            meta.segments.includes("No purchases")
              ? '"No purchases": customers whose only orders in the data are returns.'
              : undefined
          }
        />
        <ChartCard
          title="Recency × frequency"
          subtitle="Customers per score pair: recency 5 = bought most recently, frequency 5 = ordered most often"
          busy={segments.isFetching && segments.isPlaceholderData}
          chart={
            segments.data ? (
              <Heatmap
                label="Customers by recency and frequency score"
                rows={["F5", "F4", "F3", "F2", "F1"]}
                cols={["R1", "R2", "R3", "R4", "R5"]}
                cells={rfmCells(segments.data)}
                rowHeader="frequency score"
                colHeader="recency score"
                scale={["Fewest", "Most customers"]}
                maxCell={56}
              />
            ) : (
              <p className="loading">Loading…</p>
            )
          }
          table={
            segments.data ? (
              <DataTable
                rowKey={(row) => `${row.r}:${row.f}`}
                rows={segments.data.grid}
                columns={[
                  { key: "r", label: "Recency score", numeric: true, render: (row) => row.r },
                  { key: "f", label: "Frequency score", numeric: true, render: (row) => row.f },
                  {
                    key: "customers",
                    label: "Customers",
                    numeric: true,
                    render: (row) => formatInteger(row.customers),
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
