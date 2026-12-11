import type { KpiValue, MetricInfo } from "../api/types";
import { formatChange, formatValue } from "../lib/format";

const COMPARISON_LABEL: Record<string, string> = {
  previous_period: "vs previous period",
  previous_year: "vs previous year",
};

/**
 * The change versus the comparison period. Colour says whether the change is good news
 * (direction x "higher is better"), and the arrow and sign say the direction, so the
 * meaning never rests on colour alone.
 */
export function Delta({
  kpi,
  metric,
  comparison,
  coverage,
}: {
  kpi: KpiValue;
  metric: MetricInfo;
  comparison: string;
  coverage: "full" | "partial" | "none" | undefined;
}) {
  if (comparison === "none") return null;
  if (kpi.change === null) {
    const reason =
      coverage === "none"
        ? "No data for the comparison period"
        : coverage === "partial"
          ? "Comparison period only partly covered"
          : "No comparison";
    return <p className="delta neutral">{reason}</p>;
  }
  const up = kpi.change > 0;
  const tone = kpi.change === 0 ? "neutral" : up === metric.higherIsBetter ? "good" : "bad";
  return (
    <p className={`delta ${tone}`}>
      <span aria-hidden="true">{kpi.change === 0 ? "■" : up ? "▲" : "▼"}</span>{" "}
      {formatChange(kpi.change)} <span className="muted">{COMPARISON_LABEL[comparison]}</span>
    </p>
  );
}

export function StatTile({
  kpi,
  metric,
  comparison,
  coverage,
  hero = false,
}: {
  kpi: KpiValue;
  metric: MetricInfo;
  comparison: string;
  coverage: "full" | "partial" | "none" | undefined;
  hero?: boolean;
}) {
  return (
    <div className={hero ? "stat-tile hero" : "stat-tile"}>
      <p className="stat-label" title={metric.description}>
        {metric.label}
      </p>
      <p className="stat-value">{formatValue(kpi.value, metric.unit, hero ? "full" : "compact")}</p>
      <Delta kpi={kpi} metric={metric} comparison={comparison} coverage={coverage} />
      {kpi.previous !== null && comparison !== "none" ? (
        <p className="stat-previous muted">
          Before: {formatValue(kpi.previous, metric.unit, "compact")}
        </p>
      ) : null}
    </div>
  );
}
