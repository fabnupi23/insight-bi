import { type ReactNode, useId, useState } from "react";

export interface Column<Row> {
  key: string;
  label: string;
  /** Numeric columns align right and use tabular figures. */
  numeric?: boolean;
  render: (row: Row) => ReactNode;
}

/** The table-view twin of a chart: every value the chart shows, without hovering. */
export function DataTable<Row>({
  columns,
  rows,
  caption,
  rowKey,
}: {
  columns: Column<Row>[];
  rows: Row[];
  caption?: string;
  rowKey: (row: Row, index: number) => string;
}) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        {caption ? <caption>{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={column.numeric ? "numeric" : undefined}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((column) => (
                <td key={column.key} className={column.numeric ? "numeric" : undefined}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The container every chart mounts in: title and subtitle, a chart / table toggle (the
 * table is the accessible equivalent of the chart), an optional CSV download of the same
 * slice, and a "busy" state that keeps the previous render visible while new data loads.
 */
export function ChartCard({
  title,
  subtitle,
  chart,
  table,
  csvHref,
  actions,
  busy = false,
  footnote,
  className,
}: {
  title: string;
  subtitle?: ReactNode;
  chart: ReactNode;
  table?: ReactNode;
  csvHref?: string;
  actions?: ReactNode;
  busy?: boolean;
  footnote?: ReactNode;
  className?: string;
}) {
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();
  return (
    <figure
      className={`card chart-card${className ? ` ${className}` : ""}`}
      aria-labelledby={titleId}
      aria-busy={busy}
    >
      <figcaption className="card-header">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle ? <p className="subtitle">{subtitle}</p> : null}
        </div>
        <div className="card-actions">
          {actions}
          {table ? (
            <button
              type="button"
              className="ghost"
              aria-pressed={showTable}
              onClick={() => setShowTable((value) => !value)}
            >
              {showTable ? "Show chart" : "Show table"}
            </button>
          ) : null}
          {csvHref ? (
            <a className="ghost button-link" href={csvHref} download>
              Download CSV
            </a>
          ) : null}
        </div>
      </figcaption>
      <div className={busy ? "card-body busy" : "card-body"}>
        {showTable && table ? table : chart}
      </div>
      {footnote ? <p className="footnote">{footnote}</p> : null}
    </figure>
  );
}
