import { useDataQuality } from "../api/hooks";
import type { DataQuality as Quality } from "../api/types";
import { BarList } from "../charts/BarList";
import { ChartCard, DataTable } from "../charts/ChartCard";
import { ErrorNotice } from "../components/Layout";
import { formatInteger, formatPercent, formatValue, humanize } from "../lib/format";

/** What each rule catches, in the order the pipeline applies them (first match wins). */
const RULES: Record<string, string> = {
  sheet_overlap: "Invoice already in an earlier sheet (1–9 Dec 2010 is in both yearly sheets)",
  unparseable: "Missing or malformed invoice, stock code, quantity, price, date or country",
  duplicate_line: "Exact repeat of a line within a sheet",
  non_merchandise: "Postage, fees, bank charges, manual adjustments, vouchers, test codes",
  invalid_price: "Unit price zero or negative",
  stock_adjustment: "Negative quantity outside a cancellation (damaged or lost stock)",
  invalid_return: "Positive quantity on a cancellation",
};

const SAMPLE_COLUMNS = [
  "sheet",
  "row",
  "invoice",
  "stockCode",
  "description",
  "quantity",
  "unitPrice",
  "invoiceDate",
  "customerId",
  "country",
] as const;

const duration = (start: string, end: string | null) =>
  end ? `${Math.round((Date.parse(end) - Date.parse(start)) / 1000)} s` : "running";
const timestamp = (value: string) => value.replace("T", " ").slice(0, 19) + " UTC";

function RunSummary({ data }: { data: Quality }) {
  const { run } = data;
  const loaded = run.rowsRead ? run.rowsLoaded / run.rowsRead : 0;
  return (
    <section className="card" aria-labelledby="run-title">
      <div className="card-header">
        <div>
          <h2 id="run-title">Published load</h2>
          <p className="subtitle">
            {run.sourceName} · run #{run.id} · {timestamp(run.startedAt)} · took{" "}
            {duration(run.startedAt, run.finishedAt)}
          </p>
        </div>
      </div>
      <div className="quality-summary">
        <div className="stat-tile">
          <p className="stat-label">Rows read</p>
          <p className="stat-value">{formatInteger(run.rowsRead)}</p>
        </div>
        <div className="stat-tile">
          <p className="stat-label">Rows loaded</p>
          <p className="stat-value">{formatInteger(run.rowsLoaded)}</p>
          <div
            className="meter"
            role="meter"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(loaded * 100)}
            aria-label="Share of rows loaded"
          >
            <span
              ref={(element) => {
                if (element) element.style.width = `${loaded * 100}%`;
              }}
            />
          </div>
          <p className="muted">{formatPercent(loaded)} of the rows read</p>
        </div>
        <div className="stat-tile">
          <p className="stat-label">Rows excluded</p>
          <p className="stat-value">{formatInteger(run.rowsRead - run.rowsLoaded)}</p>
        </div>
      </div>
      {run.sourceSha256 ? (
        <p className="footnote">
          SHA-256 of the workbook: <code className="hash">{run.sourceSha256}</code>
        </p>
      ) : null}
    </section>
  );
}

export function DataQuality() {
  const quality = useDataQuality();
  if (quality.error) return <ErrorNotice error={quality.error} />;
  if (!quality.data) return <p className="loading">Loading…</p>;
  const data = quality.data;
  const rejected = data.rules.filter((rule) => rule.rule in RULES);

  return (
    <div className="page">
      <h1>Data quality</h1>
      <p className="lede">
        Every source row gets exactly one outcome: the first quality rule it breaks, or{" "}
        <em>sale</em> / <em>return</em> when it passes them all. Excluded rows are kept, with their
        source sheet and row, so every number can be traced back.
      </p>
      <RunSummary data={data} />

      <ChartCard
        title="Rows excluded per rule"
        subtitle="Rules apply in this order; a row is counted under the first rule it breaks"
        chart={
          <BarList
            label="Rows excluded per rule"
            bars={rejected.map((rule) => ({
              key: rule.rule,
              label: humanize(rule.rule),
              value: rule.rows,
              detail: `${formatPercent(rule.share)} of rows read · ${RULES[rule.rule]}`,
            }))}
            format={(value) => (value === null ? "–" : formatInteger(value))}
          />
        }
        table={
          <DataTable
            rowKey={(row) => row.rule}
            rows={data.rules}
            columns={[
              { key: "rule", label: "Outcome", render: (row) => humanize(row.rule) },
              {
                key: "what",
                label: "What it catches",
                render: (row) => RULES[row.rule] ?? "Accepted",
              },
              {
                key: "rows",
                label: "Rows",
                numeric: true,
                render: (row) => formatInteger(row.rows),
              },
              {
                key: "share",
                label: "Share",
                numeric: true,
                render: (row) => formatPercent(row.share),
              },
              {
                key: "amount",
                label: "Amount",
                numeric: true,
                render: (row) => formatValue(row.amount, "currency"),
              },
            ]}
          />
        }
        footnote="Rules with zero rows still run: they guard against inputs this dataset happens not to contain."
      />

      <section className="card" aria-labelledby="samples-title">
        <div className="card-header">
          <div>
            <h2 id="samples-title">Sample excluded rows</h2>
            <p className="subtitle">The first rows of each rule, exactly as they were read</p>
          </div>
        </div>
        {rejected
          .filter((rule) => (data.samples[rule.rule] ?? []).length > 0)
          .map((rule) => (
            <details key={rule.rule} className="samples">
              <summary>
                {humanize(rule.rule)}{" "}
                <span className="muted">({formatInteger(rule.rows)} rows)</span>
              </summary>
              <DataTable
                rowKey={(row) => `${String(row.sheet)}:${String(row.row)}`}
                rows={data.samples[rule.rule] ?? []}
                columns={SAMPLE_COLUMNS.map((column) => ({
                  key: column,
                  label: humanize(column.replace(/([A-Z])/g, "_$1").toLowerCase()),
                  numeric: column === "row" || column === "quantity" || column === "unitPrice",
                  render: (row: Record<string, string | number | null>) =>
                    row[column] === null || row[column] === undefined ? "–" : String(row[column]),
                }))}
              />
            </details>
          ))}
      </section>

      <section className="card" aria-labelledby="history-title">
        <div className="card-header">
          <div>
            <h2 id="history-title">Load history</h2>
            <p className="subtitle">
              Most recent first; a failed load never replaces the published data
            </p>
          </div>
        </div>
        <DataTable
          rowKey={(row) => String(row.id)}
          rows={data.history}
          columns={[
            { key: "id", label: "Run", numeric: true, render: (row) => `#${row.id}` },
            {
              key: "status",
              label: "Status",
              render: (row) => (
                <span className={`status ${row.status}`}>{humanize(row.status)}</span>
              ),
            },
            {
              key: "source",
              label: "Source",
              render: (row) =>
                row.sourceKind === "uci" ? "UCI dataset" : humanize(row.sourceKind),
            },
            { key: "started", label: "Started", render: (row) => timestamp(row.startedAt) },
            {
              key: "duration",
              label: "Duration",
              numeric: true,
              render: (row) => duration(row.startedAt, row.finishedAt),
            },
            {
              key: "loaded",
              label: "Rows loaded",
              numeric: true,
              render: (row) => (row.rowsLoaded === null ? "–" : formatInteger(row.rowsLoaded)),
            },
            {
              key: "version",
              label: "Version",
              numeric: true,
              render: (row) => row.dataVersion ?? "–",
            },
          ]}
        />
      </section>
    </div>
  );
}
