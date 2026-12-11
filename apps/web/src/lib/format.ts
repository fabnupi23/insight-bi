import type { Grain, MetricUnit } from "../api/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const currency = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});
const currencyCents = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const currencyCompact = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  notation: "compact",
  maximumFractionDigits: 1,
});
const integer = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });
const signedPercent = new Intl.NumberFormat("en-GB", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

export type Style = "full" | "compact" | "precise";

/**
 * A metric value as text. `compact` for tiles and axes (£9.4m, 12.9k), `full` for tables,
 * `precise` where pennies matter (average order value, small amounts).
 */
export function formatValue(
  value: number | null | undefined,
  unit: MetricUnit,
  style: Style = "full",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (unit === "ratio") return formatPercent(value);
  if (unit === "currency") {
    if (style === "compact") {
      if (Math.abs(value) >= 10_000) return currencyCompact.format(value);
      // Axes and tiles: whole pounds, except small non-zero amounts.
      return value !== 0 && Math.abs(value) < 10
        ? currencyCents.format(value)
        : currency.format(value);
    }
    if (style === "precise" || (value !== 0 && Math.abs(value) < 100))
      return currencyCents.format(value);
    return currency.format(value);
  }
  if (style === "compact" && Math.abs(value) >= 10_000) return compact.format(value);
  return Number.isInteger(value) ? integer.format(value) : decimal.format(value);
}

/** Shares and rates; values that round to zero print as 0% (never "-0%"). */
export const formatPercent = (value: number | null | undefined): string =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "–"
    : percent.format(Math.abs(value) < 0.0005 ? 0 : value);

export const formatChange = (value: number | null | undefined): string =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "–"
    : signedPercent.format(value);

export const formatInteger = (value: number): string => integer.format(value);

const parts = (date: string) => ({
  year: date.slice(0, 4),
  month: MONTHS[Number(date.slice(5, 7)) - 1]!,
  day: Number(date.slice(8, 10)),
});

/** "2011-12-09" -> "9 Dec 2011" (dates are calendar days: no time-zone conversion). */
export function formatDate(date: string): string {
  const { year, month, day } = parts(date);
  return `${day} ${month} ${year}`;
}

export function formatMonth(date: string): string {
  const { year, month } = parts(date);
  return `${month} ${year}`;
}

/** A time bucket as text for its grain. */
export function formatBucket(date: string, grain: Grain): string {
  if (grain === "month") return formatMonth(date);
  if (grain === "week") return `Week of ${formatDate(date)}`;
  return formatDate(date);
}

/**
 * A short axis tick for a bucket. A tick carries the year when it is the first shown or the
 * year changed since the previous shown tick (`previous`), so sparse ticks never lose it.
 */
export function formatTick(date: string, grain: Grain, previous?: string): string {
  const { year, month, day } = parts(date);
  const withYear = previous === undefined || parts(previous).year !== year;
  if (grain === "month") return withYear ? `${month} ${year}` : month;
  return withYear ? `${day} ${month} ${year}` : `${day} ${month}`;
}

export function formatRange(from: string, to: string): string {
  return `${formatDate(from)} – ${formatDate(to)}`;
}

/** Sentence-case labels for rule and type ids ("sheet_overlap" -> "Sheet overlap"). */
export function humanize(id: string): string {
  const text = id.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
