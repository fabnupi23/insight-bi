import { useState } from "react";
import { formatPercent } from "../lib/format";

export interface Part {
  key: string;
  label: string;
  value: number;
  /** Categorical slot 1-8: fixed per entity, so a part keeps its colour under any filter. */
  slot: number;
}

/** Approximate width of a label at the card's 12px font: enough to decide whether it fits. */
const textWidth = (text: string) => text.length * 7 + 12;

/**
 * One whole split into parts (the tall segmented bar): blocks in fixed entity order with a
 * 2px surface gap, each block's share printed inside when it fits, and a legend naming the
 * parts. Hover or focus a block for its name, amount and share.
 */
export function SegmentedBar({
  parts,
  format,
  label,
  width = 560,
}: {
  parts: Part[];
  format: (value: number) => string;
  label: string;
  width?: number;
}) {
  const [active, setActive] = useState<string | null>(null);
  const positive = parts.filter((part) => part.value > 0);
  const total = positive.reduce((sum, part) => sum + part.value, 0);
  if (total <= 0) return <p className="empty">No data for this selection.</p>;

  const focus = positive.find((part) => part.key === active);
  return (
    <div className="segmented">
      <div className="segmented-bar" role="list" aria-label={label}>
        {positive.map((part) => {
          const share = part.value / total;
          const text = formatPercent(share);
          const fits = share * width > textWidth(text);
          return (
            <div
              key={part.key}
              role="listitem"
              tabIndex={0}
              aria-label={`${part.label}: ${format(part.value)}, ${text}`}
              className={`segment slot-${part.slot}${active === part.key ? " active" : ""}`}
              ref={(element) => {
                if (element) element.style.flexGrow = String(part.value);
              }}
              onPointerEnter={() => setActive(part.key)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(part.key)}
              onBlur={() => setActive(null)}
            >
              {fits ? <span className="segment-label">{text}</span> : null}
            </div>
          );
        })}
      </div>
      {focus ? (
        <div className="tooltip static" role="status">
          <strong>{format(focus.value)}</strong>
          <span>
            {focus.label} · {formatPercent(focus.value / total)}
          </span>
        </div>
      ) : null}
      <ul className="legend" aria-hidden="true">
        {positive.map((part) => (
          <li key={part.key}>
            <span className={`swatch slot-${part.slot}`} />
            {part.label}
            {/* The block prints the share; the legend adds the amount (no number twice). */}
            <span className="amount">{format(part.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
