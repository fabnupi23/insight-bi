import { type KeyboardEvent, useState } from "react";
import { useElementWidth } from "../lib/useElementWidth";

export interface HeatCell {
  row: number;
  col: number;
  /** Position on the sequential scale, 0..1. */
  intensity: number;
  /** Printed inside the cell (only for small grids where every number fits). */
  text?: string;
  /** Tooltip lines: the value first, then what it is. */
  tooltip: [string, ...string[]];
}

/**
 * A grid on a one-hue sequential scale: the series hue at an opacity that grows with the
 * value, so near-zero recedes into the surface in light and dark mode alike. Cells are
 * separated by a 2px surface gap. One focusable grid: arrow keys move between cells.
 */
export function Heatmap({
  rows,
  cols,
  cells,
  label,
  rowHeader,
  colHeader,
  scale,
  maxCell = 36,
}: {
  rows: string[];
  cols: string[];
  cells: HeatCell[];
  label: string;
  rowHeader: string;
  colHeader: string;
  /** Labels of the scale legend's ends, e.g. ["0%", "100%"]. */
  scale: [string, string];
  maxCell?: number;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<{ row: number; col: number } | null>(null);
  if (rows.length === 0 || cols.length === 0)
    return <p className="empty">No data for this selection.</p>;

  const left = 96;
  const top = 24;
  const size = Math.max(10, Math.min(maxCell, Math.floor((width - left - 8) / cols.length)));
  const height = top + rows.length * size + 8;
  const byPosition = new Map(cells.map((cell) => [`${cell.row}:${cell.col}`, cell]));
  const labelEvery = Math.max(1, Math.ceil(28 / size));
  const focus = active ? byPosition.get(`${active.row}:${active.col}`) : undefined;

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const current = active ?? { row: 0, col: 0 };
    const moves: Record<string, { row: number; col: number }> = {
      ArrowUp: { row: current.row - 1, col: current.col },
      ArrowDown: { row: current.row + 1, col: current.col },
      ArrowLeft: { row: current.row, col: current.col - 1 },
      ArrowRight: { row: current.row, col: current.col + 1 },
    };
    if (event.key === "Escape") return setActive(null);
    const next = moves[event.key];
    if (!next) return;
    event.preventDefault();
    setActive({
      row: Math.max(0, Math.min(rows.length - 1, next.row)),
      col: Math.max(0, Math.min(cols.length - 1, next.col)),
    });
  };

  return (
    <div className="chart heatmap" ref={ref}>
      <svg
        width={Math.min(width, left + cols.length * size + 8)}
        height={height}
        role="img"
        aria-label={`${label}. Rows: ${rowHeader}; columns: ${colHeader}. Use the arrow keys to read each cell.`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onFocus={() => setActive((current) => current ?? { row: 0, col: 0 })}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
      >
        {cols.map((col, index) =>
          index % labelEvery === 0 ? (
            <text
              key={col}
              className="tick"
              x={left + index * size + size / 2}
              y={14}
              textAnchor="middle"
            >
              {col}
            </text>
          ) : null,
        )}
        {rows.map((row, index) => (
          <text
            key={row}
            className="tick"
            x={left - 8}
            y={top + index * size + size / 2}
            dy="0.32em"
            textAnchor="end"
          >
            {row}
          </text>
        ))}
        {cells.map((cell) => {
          const isActive = active?.row === cell.row && active.col === cell.col;
          return (
            <g
              key={`${cell.row}:${cell.col}`}
              onPointerEnter={() => setActive({ row: cell.row, col: cell.col })}
            >
              <rect
                className={isActive ? "heat-cell active" : "heat-cell"}
                x={left + cell.col * size + 1}
                y={top + cell.row * size + 1}
                width={size - 2}
                height={size - 2}
                rx={2}
                fillOpacity={0.06 + 0.94 * Math.max(0, Math.min(1, cell.intensity))}
              />
              {cell.text && size >= 28 ? (
                <text
                  className={cell.intensity > 0.55 ? "cell-label on-dark" : "cell-label"}
                  x={left + cell.col * size + size / 2}
                  y={top + cell.row * size + size / 2}
                  dy="0.32em"
                  textAnchor="middle"
                >
                  {cell.text}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {focus ? (
        <div
          className="tooltip"
          role="status"
          ref={(element) => {
            if (!element || !active) return;
            const x = left + (active.col + 1) * size + 8;
            const flip = x > width - 200;
            element.style.left = `${flip ? left + active.col * size - 8 : x}px`;
            element.style.transform = flip ? "translateX(-100%)" : "none";
            element.style.top = `${top + active.row * size}px`;
          }}
        >
          <strong>{focus.tooltip[0]}</strong>
          {focus.tooltip.slice(1).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
      ) : null}
      <div className="scale-legend" aria-hidden="true">
        <span>{scale[0]}</span>
        <span className="scale-ramp" />
        <span>{scale[1]}</span>
      </div>
    </div>
  );
}
