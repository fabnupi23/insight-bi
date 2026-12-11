import type { Meta, MetricId, MetricInfo } from "../api/types";

/** The catalog entry of a metric (label, unit, description), as served by /meta. */
export const metricInfo = (meta: Meta, id: MetricId): MetricInfo => {
  const info = meta.metrics.find((metric) => metric.id === id);
  if (!info) throw new Error(`Unknown metric ${id}`);
  return info;
};
