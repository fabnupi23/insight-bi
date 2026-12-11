/** Response shapes of the InsightBI API (apps/api/src/analytics/queries.ts). */

export type MetricId =
  | "net_revenue"
  | "gross_revenue"
  | "returns"
  | "return_rate"
  | "orders"
  | "average_order_value"
  | "units"
  | "active_customers"
  | "new_customers"
  | "returning_share";

export type MetricUnit = "currency" | "count" | "ratio";
export type Grain = "day" | "week" | "month";
export type Comparison = "none" | "previous_period" | "previous_year";
export type Dimension = "country" | "segment" | "customer_type" | "product";

export interface MetricInfo {
  id: MetricId;
  label: string;
  description: string;
  unit: MetricUnit;
  higherIsBetter: boolean;
  perProduct: boolean;
}

export interface Meta {
  dataVersion: number;
  publishedAt: string;
  dateRange: { minDate: string; maxDate: string };
  source: {
    kind: string;
    name: string;
    citation: string | null;
    license: string | null;
    url: string | null;
  };
  countries: { name: string; orders: number }[];
  segments: string[];
  customerTypes: string[];
  grains: Grain[];
  metrics: MetricInfo[];
  dimensions: { id: Dimension; label: string }[];
}

export interface Period {
  from: string;
  to: string;
}

export interface KpiValue {
  metric: MetricId;
  value: number | null;
  previous: number | null;
  change: number | null;
}

export interface Kpis {
  period: Period;
  comparison: (Period & { type: Comparison; coverage: "full" | "partial" | "none" }) | null;
  values: KpiValue[];
}

export interface TimeseriesPoint {
  period: string;
  value: number | null;
  partial: boolean;
}

export interface Timeseries {
  metric: MetricId;
  grain: Grain;
  period: Period;
  points: TimeseriesPoint[];
}

export interface BreakdownRow {
  key: string | null;
  label: string;
  value: number | null;
  share: number | null;
  members: number;
}

export interface Breakdown {
  dimension: Dimension;
  metric: MetricId;
  total: number | null;
  period: Period;
  rows: BreakdownRow[];
}

export interface CohortCell {
  offset: number;
  customers: number;
  retention: number;
  revenue: number;
}

export interface Cohorts {
  period: Period;
  lastMonth: { month: string; partial: boolean };
  ignoredFilters: string[];
  cohorts: { cohort: string; size: number; cells: CohortCell[] }[];
}

export interface SegmentSummary {
  segment: string;
  customers: number;
  share: number;
  netRevenue: number;
  revenueShare: number;
  avgRecencyDays: number | null;
  avgFrequency: number;
  avgMonetary: number;
}

export interface Segments {
  asOf: string;
  ignoredFilters: string[];
  segments: SegmentSummary[];
  grid: { r: number; f: number; customers: number }[];
}

export interface DataQuality {
  run: {
    id: number;
    sourceKind: string;
    sourceName: string;
    sourceSha256: string | null;
    startedAt: string;
    finishedAt: string | null;
    rowsRead: number;
    rowsLoaded: number;
  };
  rules: { rule: string; rows: number; amount: number; share: number }[];
  samples: Record<string, Record<string, string | number | null>[]>;
  history: {
    id: number;
    status: string;
    sourceKind: string;
    startedAt: string;
    finishedAt: string | null;
    rowsRead: number | null;
    rowsLoaded: number | null;
    dataVersion: number | null;
  }[];
}
