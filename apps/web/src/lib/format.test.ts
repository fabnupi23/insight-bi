import { describe, expect, it } from "vitest";
import { META } from "../test/fake-api";
import {
  formatBucket,
  formatChange,
  formatDate,
  formatMonth,
  formatPercent,
  formatRange,
  formatTick,
  formatValue,
  humanize,
} from "./format";
import { metricInfo } from "./metrics";

describe("formatValue", () => {
  it("prints missing and non-finite values as a dash", () => {
    expect(formatValue(null, "count")).toBe("–");
    expect(formatValue(undefined, "currency")).toBe("–");
    expect(formatValue(Number.NaN, "ratio")).toBe("–");
  });

  it("formats currency by style", () => {
    expect(formatValue(9_370_176, "currency")).toBe("£9,370,176");
    expect(formatValue(9_370_176, "currency", "compact")).toBe("£9.4m");
    expect(formatValue(519.43, "currency", "precise")).toBe("£519.43");
    // Small amounts keep their pennies in tables, whole pounds otherwise.
    expect(formatValue(52.2, "currency")).toBe("£52.20");
    expect(formatValue(519.43, "currency")).toBe("£519");
  });

  it("never prints pennies on a compact zero (axis ticks)", () => {
    expect(formatValue(0, "currency", "compact")).toBe("£0");
    expect(formatValue(0, "currency")).toBe("£0");
    expect(formatValue(519.4, "currency", "compact")).toBe("£519");
    expect(formatValue(2.55, "currency", "compact")).toBe("£2.55");
  });

  it("formats counts and ratios", () => {
    expect(formatValue(18_900, "count", "compact")).toBe("18.9k");
    expect(formatValue(4_261, "count", "compact")).toBe("4,261");
    expect(formatValue(18.25, "count")).toBe("18.3");
    expect(formatValue(0.0478, "ratio")).toBe("4.8%");
  });
});

describe("percentages and changes", () => {
  it("never prints a negative zero share", () => {
    expect(formatPercent(-0.0001)).toBe("0%");
    expect(formatPercent(0.25)).toBe("25%");
    expect(formatPercent(null)).toBe("–");
  });

  it("signs changes except zero", () => {
    expect(formatChange(0.021)).toBe("+2.1%");
    expect(formatChange(-0.04)).toBe("-4%");
    expect(formatChange(0)).toBe("0%");
    expect(formatChange(null)).toBe("–");
  });
});

describe("dates", () => {
  it("formats calendar days without time-zone shifts", () => {
    expect(formatDate("2011-12-09")).toBe("9 Dec 2011");
    expect(formatMonth("2010-12-01")).toBe("Dec 2010");
    expect(formatRange("2010-12-10", "2011-12-09")).toBe("10 Dec 2010 – 9 Dec 2011");
  });

  it("formats buckets per grain", () => {
    expect(formatBucket("2011-02-01", "month")).toBe("Feb 2011");
    expect(formatBucket("2011-02-07", "week")).toBe("Week of 7 Feb 2011");
    expect(formatBucket("2011-02-07", "day")).toBe("7 Feb 2011");
  });

  it("adds the year to the first tick and whenever it changes", () => {
    expect(formatTick("2010-12-01", "month")).toBe("Dec 2010");
    expect(formatTick("2011-02-01", "month", "2010-12-01")).toBe("Feb 2011");
    expect(formatTick("2011-04-01", "month", "2011-02-01")).toBe("Apr");
    expect(formatTick("2011-04-04", "week")).toBe("4 Apr 2011");
    expect(formatTick("2011-04-11", "day", "2011-04-04")).toBe("11 Apr");
  });
});

describe("labels", () => {
  it("humanizes ids", () => {
    expect(humanize("sheet_overlap")).toBe("Sheet overlap");
    expect(humanize("guest")).toBe("Guest");
  });

  it("looks up metric metadata and rejects unknown ids", () => {
    expect(metricInfo(META, "orders").unit).toBe("count");
    expect(() => metricInfo({ ...META, metrics: [] }, "orders")).toThrow("Unknown metric orders");
  });
});
