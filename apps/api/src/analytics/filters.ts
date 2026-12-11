import { z } from "zod";
import { ValidationError } from "../lib/errors.js";
import { CUSTOMER_TYPES, SEGMENTS } from "./catalog.js";

/** A calendar date "YYYY-MM-DD" that actually exists (2011-02-30 is rejected). */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date in YYYY-MM-DD format")
  // Zod runs refinements even after the regex failed, so guard against an invalid Date.
  .refine((value) => {
    const date = toUtcDate(value);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "is not a valid calendar date");

/** Repeated query parameters (`?country=France&country=Germany`) arrive as arrays. */
export const list = <T extends z.ZodType<string>>(item: T, max: number) =>
  z
    .preprocess(
      (value) => (Array.isArray(value) ? (value as unknown[]) : [value]),
      z.array(item).max(max, `at most ${max} values`),
    )
    // Order does not change the result; sorting makes the cache key canonical.
    .transform((values) => [...new Set(values)].sort());

/** The slicing filters every dashboard view shares. */
export const filterSchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  country: list(z.string().trim().min(1).max(64), 50).optional(),
  segment: list(z.enum(SEGMENTS), SEGMENTS.length).optional(),
  customer_type: list(z.enum(CUSTOMER_TYPES), CUSTOMER_TYPES.length).optional(),
});
export type FilterInput = z.infer<typeof filterSchema>;

/** Filters with the date range resolved against the published data. */
export interface Filters {
  from: string;
  to: string;
  countries: string[];
  segments: string[];
  customerTypes: string[];
}

export interface DataRange {
  minDate: string;
  maxDate: string;
}

/**
 * Resolves the date range against the published data: a missing bound means the first /
 * last day of data, and a range reaching beyond the data is clamped to it, so every
 * response reports the period it actually covers (days without data are not invented as
 * zeros). Inverted ranges and ranges that miss the data entirely are rejected.
 */
export function resolveFilters(input: FilterInput, range: DataRange): Filters {
  if (input.from && input.to && input.from > input.to) {
    throw new ValidationError("Invalid date range", [
      { path: "from", message: "must not be after `to`" },
    ]);
  }
  const from = input.from && input.from > range.minDate ? input.from : range.minDate;
  const to = input.to && input.to < range.maxDate ? input.to : range.maxDate;
  if (from > to) {
    throw new ValidationError("The date range does not overlap the data", [
      { path: "from", message: `data covers ${range.minDate} to ${range.maxDate}` },
    ]);
  }
  return {
    from,
    to,
    countries: input.country ?? [],
    segments: input.segment ?? [],
    customerTypes: input.customer_type ?? [],
  };
}

export const COMPARISONS = ["none", "previous_period", "previous_year"] as const;
export type Comparison = (typeof COMPARISONS)[number];

/** The period a range is compared with: the same number of days just before, or a year earlier. */
export function comparisonRange(
  from: string,
  to: string,
  comparison: Comparison,
): { from: string; to: string } | null {
  if (comparison === "none") return null;
  if (comparison === "previous_year") return { from: shiftYears(from, -1), to: shiftYears(to, -1) };
  const days = daysBetween(from, to) + 1;
  return { from: addDays(from, -days), to: addDays(from, -1) };
}

export function toUtcDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

const formatDate = (date: Date): string => date.toISOString().slice(0, 10);

export function addDays(value: string, days: number): string {
  const date = toUtcDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDate(date);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcDate(to).getTime() - toUtcDate(from).getTime()) / 86_400_000);
}

/** Same month and day `years` away; 29 February becomes 28 February in a common year. */
export function shiftYears(value: string, years: number): string {
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year + years, month - 1, day));
  if (target.getUTCMonth() !== month - 1) target.setUTCDate(0);
  return formatDate(target);
}
