import type { Query } from "../api/client";

/**
 * The slicing filters every view shares. They live in the URL (same parameter names as the
 * API), so any view can be bookmarked, shared or reloaded exactly as it was.
 */
export interface Filters {
  from?: string;
  to?: string;
  countries: string[];
  segments: string[];
  customerTypes: string[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_VALUES = 50;

const list = (params: URLSearchParams, key: string): string[] =>
  [
    ...new Set(
      params
        .getAll(key)
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ]
    .slice(0, MAX_VALUES)
    .sort();

/** Reads filters from a query string; malformed dates are ignored rather than sent on. */
export function readFilters(params: URLSearchParams): Filters {
  const from = params.get("from") ?? undefined;
  const to = params.get("to") ?? undefined;
  return {
    from: from && DATE.test(from) ? from : undefined,
    to: to && DATE.test(to) ? to : undefined,
    countries: list(params, "country"),
    segments: list(params, "segment"),
    customerTypes: list(params, "customer_type"),
  };
}

/** Writes filters into a copy of `params`, keeping unrelated (page) parameters. */
export function writeFilters(params: URLSearchParams, filters: Filters): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of ["from", "to", "country", "segment", "customer_type"]) next.delete(key);
  if (filters.from) next.set("from", filters.from);
  if (filters.to) next.set("to", filters.to);
  for (const country of filters.countries) next.append("country", country);
  for (const segment of filters.segments) next.append("segment", segment);
  for (const type of filters.customerTypes) next.append("customer_type", type);
  return next;
}

/** The API's names for the same filters. */
export function apiFilters(filters: Filters): Query {
  return {
    from: filters.from,
    to: filters.to,
    country: filters.countries,
    segment: filters.segments,
    customer_type: filters.customerTypes,
  };
}

export const activeFilterCount = (filters: Filters): number =>
  (filters.from || filters.to ? 1 : 0) +
  filters.countries.length +
  filters.segments.length +
  filters.customerTypes.length;

export function toggle(values: string[], value: string): string[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value].sort();
}

// ------------------------------------------------------------------ date presets

export interface DatePreset {
  id: string;
  label: string;
  from?: string;
  to?: string;
}

const shift = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

/**
 * Presets relative to the *last day of data* (the dataset is historical: "last 30 days"
 * from today would be empty), plus one per calendar year the data touches.
 */
export function datePresets(range: { minDate: string; maxDate: string }): DatePreset[] {
  const { minDate, maxDate } = range;
  const presets: DatePreset[] = [
    { id: "all", label: "All data" },
    { id: "12m", label: "Last 12 months", from: shift(maxDate, -364), to: maxDate },
    { id: "90d", label: "Last 90 days", from: shift(maxDate, -89), to: maxDate },
    { id: "30d", label: "Last 30 days", from: shift(maxDate, -29), to: maxDate },
  ];
  for (let year = Number(maxDate.slice(0, 4)); year >= Number(minDate.slice(0, 4)); year -= 1) {
    presets.push({
      id: String(year),
      label: String(year),
      from: `${year}-01-01`,
      to: `${year}-12-31`,
    });
  }
  return presets;
}

/** The preset matching the current range, if any. */
export function activePreset(presets: DatePreset[], filters: Filters): DatePreset | undefined {
  return presets.find((preset) => preset.from === filters.from && preset.to === filters.to);
}
