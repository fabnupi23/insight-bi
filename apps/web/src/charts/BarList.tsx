import { useState } from "react";

export interface Bar {
  key: string;
  label: string;
  value: number | null;
  /** Shown in the tooltip only (a bar's end label is one number). */
  detail?: string;
  /** Aggregated rest ("Other"): drawn in the de-emphasis gray, not selectable. */
  muted?: boolean;
}

/**
 * Ranked horizontal bars: one hue for every bar (the categories are not ordered, so no
 * value ramp), the value at the tip, the aggregated "Other" in gray. Bars are 14px thick
 * with a 4px rounded data end and a square baseline. When `onSelect` is given, each bar
 * is a toggle button that cross-filters the dashboard.
 */
export function BarList({
  bars,
  format,
  onSelect,
  selected = [],
  label,
}: {
  bars: Bar[];
  format: (value: number | null) => string;
  onSelect?: (key: string) => void;
  selected?: string[];
  label: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  if (bars.length === 0) return <p className="empty">No data for this selection.</p>;

  const max = Math.max(0, ...bars.map((bar) => bar.value ?? 0));
  const width = (value: number | null) =>
    max > 0 && value !== null && value > 0 ? (value / max) * 100 : 0;

  return (
    <ul className="bar-list" aria-label={label}>
      {bars.map((bar) => {
        const interactive = Boolean(onSelect) && !bar.muted;
        const isSelected = selected.includes(bar.key);
        const content = (
          <>
            <span className="bar-label" title={bar.label}>
              {bar.label}
            </span>
            <span className="bar-track">
              <span
                className={bar.muted ? "bar muted" : "bar"}
                ref={(element) => {
                  if (element) element.style.width = `${width(bar.value)}%`;
                }}
              />
              <span className="bar-value">{format(bar.value)}</span>
            </span>
          </>
        );
        const tooltip =
          hover === bar.key && bar.detail ? (
            <span className="tooltip inline" role="status">
              <strong>{format(bar.value)}</strong>
              <span>{bar.label}</span>
              <span className="muted">{bar.detail}</span>
            </span>
          ) : null;
        const events = {
          onPointerEnter: () => setHover(bar.key),
          onPointerLeave: () => setHover(null),
          onFocus: () => setHover(bar.key),
          onBlur: () => setHover(null),
        };
        return (
          <li key={bar.key} className={isSelected ? "selected" : undefined}>
            {interactive ? (
              <button
                type="button"
                className="bar-row"
                aria-pressed={isSelected}
                aria-label={`${bar.label}: ${format(bar.value)}. ${isSelected ? "Remove filter" : "Filter by this"}`}
                onClick={() => onSelect?.(bar.key)}
                {...events}
              >
                {content}
              </button>
            ) : (
              <div className="bar-row" tabIndex={bar.detail ? 0 : undefined} {...events}>
                {content}
              </div>
            )}
            {tooltip}
          </li>
        );
      })}
    </ul>
  );
}
