import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import { type KeyboardEvent, type PointerEvent, useState } from "react";
import type { Grain, MetricUnit, TimeseriesPoint } from "../api/types";
import { formatBucket, formatTick, formatValue } from "../lib/format";
import { useElementWidth } from "../lib/useElementWidth";

const HEIGHT = 260;
const MARGIN = { top: 16, right: 72, bottom: 28, left: 60 };

/**
 * A single-series trend: 2px line over a 10% wash, hairline grid, value labelled at the end
 * of the line, and a crosshair that snaps to the nearest bucket (pointer or arrow keys).
 * A partial bucket (a month the data or the range cuts short) is drawn faded with a hollow
 * marker, so a short month does not read as a drop.
 */
export function LineChart({
  points,
  grain,
  unit,
  label,
}: {
  points: TimeseriesPoint[];
  grain: Grain;
  unit: MetricUnit;
  label: string;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  if (points.length === 0) return <p className="empty">No data for this selection.</p>;

  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const values = points.map((point) => point.value ?? 0);
  const y = scaleLinear()
    .domain([Math.min(0, ...values), Math.max(0, ...values)])
    .nice(5)
    .range([innerHeight, 0]);
  const x = (index: number) =>
    points.length === 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth;

  const defined = points
    .map((point, index) => ({ ...point, index }))
    .filter((point) => point.value !== null);
  // Partial buckets can only sit at either end of the range: draw the full run solid, and
  // each partial end faded, joined to its full neighbour.
  const firstFull = defined.findIndex((point) => !point.partial);
  const lastFull = defined.findLastIndex((point) => !point.partial);
  const solid = firstFull >= 0 ? defined.slice(firstFull, lastFull + 1) : [];
  const fadedHead = firstFull > 0 ? defined.slice(0, firstFull + 1) : [];
  const fadedTail = firstFull < 0 ? defined : defined.slice(lastFull);

  const path = line<{ index: number; value: number | null }>()
    .x((point) => x(point.index))
    .y((point) => y(point.value ?? 0));
  const wash = area<{ index: number; value: number | null }>()
    .x((point) => x(point.index))
    .y0(y(0))
    .y1((point) => y(point.value ?? 0));

  const tickCount = Math.max(2, Math.min(points.length, Math.floor(innerWidth / 90)));
  const step = Math.max(1, Math.ceil(points.length / tickCount));
  const xTicks = points
    .map((point, index) => ({ point, index }))
    .filter(({ index }) => index % step === 0);

  const nearest = (clientX: number, rect: DOMRect) => {
    const position = clientX - rect.left - MARGIN.left;
    const index =
      points.length === 1 ? 0 : Math.round((position / innerWidth) * (points.length - 1));
    return Math.max(0, Math.min(points.length - 1, index));
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) =>
    setActive(nearest(event.clientX, event.currentTarget.getBoundingClientRect()));

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const current = active ?? points.length - 1;
    const moves: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      Home: 0,
      End: points.length - 1,
    };
    if (event.key === "Escape") return setActive(null);
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.max(0, Math.min(points.length - 1, next)));
  };

  const end = defined.at(-1);
  const focus = active !== null ? points[active] : undefined;
  const tooltipLeft = active !== null ? MARGIN.left + x(active) : 0;

  return (
    <div className="chart" ref={ref}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`${label} by ${grain}. Use the arrow keys to read each ${grain}.`}
        tabIndex={0}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive((current) => current ?? points.length - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          {y.ticks(5).map((tick) => (
            <g key={tick} transform={`translate(0,${y(tick)})`}>
              <line className={tick === 0 ? "axis-line" : "grid-line"} x2={innerWidth} />
              <text className="tick" x={-8} dy="0.32em" textAnchor="end">
                {formatValue(tick, unit, "compact")}
              </text>
            </g>
          ))}
          {xTicks.map(({ point, index }, position) => (
            <text
              key={point.period}
              className="tick"
              x={x(index)}
              y={innerHeight + 18}
              textAnchor="middle"
            >
              {formatTick(point.period, grain, xTicks[position - 1]?.point.period)}
            </text>
          ))}
          <path className="series-wash" d={wash(solid) ?? undefined} />
          <path className="series-line" d={path(solid) ?? undefined} />
          {fadedHead.length > 1 ? (
            <path className="series-line partial" d={path(fadedHead) ?? undefined} />
          ) : null}
          {fadedTail.length > 1 ? (
            <path className="series-line partial" d={path(fadedTail) ?? undefined} />
          ) : null}
          {end ? (
            <g transform={`translate(${x(end.index)},${y(end.value ?? 0)})`}>
              <circle className={end.partial ? "series-dot hollow" : "series-dot"} r={4} />
              <text className="end-label" x={10} dy="0.32em">
                {formatValue(end.value, unit, "compact")}
              </text>
            </g>
          ) : null}
          {focus && active !== null ? (
            <g>
              <line className="crosshair" x1={x(active)} x2={x(active)} y2={innerHeight} />
              {focus.value !== null ? (
                <circle
                  className={focus.partial ? "series-dot hollow" : "series-dot"}
                  cx={x(active)}
                  cy={y(focus.value)}
                  r={4}
                />
              ) : null}
            </g>
          ) : null}
        </g>
      </svg>
      {focus ? (
        <div
          className="tooltip"
          role="status"
          ref={(element) => {
            if (!element) return;
            // Keep the tooltip inside the chart: flip it to the left near the right edge.
            const flip = tooltipLeft > width - 200;
            element.style.left = `${flip ? tooltipLeft - 12 : tooltipLeft + 12}px`;
            element.style.transform = flip ? "translateX(-100%)" : "none";
            element.style.top = `${MARGIN.top}px`;
          }}
        >
          <strong>{formatValue(focus.value, unit, "precise")}</strong>
          <span>{formatBucket(focus.period, grain)}</span>
          {focus.partial ? (
            <span className="muted">Partial {grain}: not every day is in range</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
