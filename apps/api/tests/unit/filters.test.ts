import { describe, expect, it } from "vitest";
import {
  addDays,
  comparisonRange,
  daysBetween,
  filterSchema,
  resolveFilters,
  shiftYears,
} from "../../src/analytics/filters.js";
import { ValidationError } from "../../src/lib/errors.js";

const range = { minDate: "2010-12-01", maxDate: "2011-12-09" };

describe("filterSchema", () => {
  it("accepts single and repeated values, deduplicated and sorted", () => {
    const parsed = filterSchema.parse({
      country: ["Spain", "France", "Spain"],
      segment: "Champions",
    });
    expect(parsed.country).toEqual(["France", "Spain"]);
    expect(parsed.segment).toEqual(["Champions"]);
  });

  it("rejects impossible dates, unknown segments and long lists", () => {
    expect(filterSchema.safeParse({ from: "2011-02-29" }).success).toBe(false);
    expect(filterSchema.safeParse({ from: "2012-02-29" }).success).toBe(true);
    expect(filterSchema.safeParse({ from: "11/02/2011" }).success).toBe(false);
    expect(filterSchema.safeParse({ segment: "VIP" }).success).toBe(false);
    expect(
      filterSchema.safeParse({ country: Array.from({ length: 51 }, (_, i) => `C${i}`) }).success,
    ).toBe(false);
  });
});

describe("resolveFilters", () => {
  it("defaults and clamps the range to the data", () => {
    expect(resolveFilters({}, range)).toMatchObject({
      from: "2010-12-01",
      to: "2011-12-09",
      countries: [],
    });
    expect(resolveFilters({ from: "2001-01-01", to: "2031-01-01" }, range)).toMatchObject(
      range && { from: "2010-12-01", to: "2011-12-09" },
    );
    expect(resolveFilters({ from: "2011-03-01", to: "2011-03-31" }, range)).toMatchObject({
      from: "2011-03-01",
      to: "2011-03-31",
    });
  });

  it("rejects inverted ranges and ranges outside the data", () => {
    expect(() => resolveFilters({ from: "2011-03-02", to: "2011-03-01" }, range)).toThrow(
      ValidationError,
    );
    expect(() => resolveFilters({ from: "2012-01-01" }, range)).toThrow(/does not overlap/);
    expect(() => resolveFilters({ to: "2009-01-01" }, range)).toThrow(/does not overlap/);
  });
});

describe("comparison periods", () => {
  it("uses the same number of days just before", () => {
    expect(comparisonRange("2011-02-01", "2011-03-05", "previous_period")).toEqual({
      from: "2010-12-30",
      to: "2011-01-31",
    });
    expect(comparisonRange("2011-03-01", "2011-03-01", "previous_period")).toEqual({
      from: "2011-02-28",
      to: "2011-02-28",
    });
  });

  it("shifts by a year, mapping 29 February to 28 February", () => {
    expect(comparisonRange("2012-02-29", "2012-03-31", "previous_year")).toEqual({
      from: "2011-02-28",
      to: "2011-03-31",
    });
    expect(shiftYears("2011-12-09", -1)).toBe("2010-12-09");
  });

  it("is absent for none", () => {
    expect(comparisonRange("2011-01-01", "2011-01-31", "none")).toBeNull();
  });

  it("does date arithmetic in UTC", () => {
    expect(addDays("2011-03-27", 1)).toBe("2011-03-28"); // a DST change in Europe
    expect(daysBetween("2010-12-01", "2011-12-09")).toBe(373);
  });
});
