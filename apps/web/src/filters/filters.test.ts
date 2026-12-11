import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  activePreset,
  apiFilters,
  datePresets,
  readFilters,
  toggle,
  writeFilters,
} from "./filters";

const range = { minDate: "2009-12-01", maxDate: "2011-12-09" };

describe("URL filters", () => {
  it("reads lists deduplicated and sorted, and drops malformed dates", () => {
    const filters = readFilters(
      new URLSearchParams(
        "from=2011-01-01&to=nope&country=UK&country=France&country=UK&country=%20&segment=Champions",
      ),
    );
    expect(filters).toEqual({
      from: "2011-01-01",
      to: undefined,
      countries: ["France", "UK"],
      segments: ["Champions"],
      customerTypes: [],
    });
  });

  it("caps the number of values per list", () => {
    const params = new URLSearchParams(
      Array.from({ length: 60 }, (_, index) => ["country", `C${String(index).padStart(2, "0")}`]),
    );
    expect(readFilters(params).countries).toHaveLength(50);
  });

  it("writes filters and keeps page parameters", () => {
    const next = writeFilters(new URLSearchParams("metric=orders&country=Spain"), {
      from: "2011-01-01",
      to: "2011-06-30",
      countries: ["France", "UK"],
      segments: ["At risk"],
      customerTypes: ["guest"],
    });
    expect(next.toString()).toBe(
      "metric=orders&from=2011-01-01&to=2011-06-30&country=France&country=UK&segment=At+risk&customer_type=guest",
    );
  });

  it("round-trips through the URL", () => {
    const filters = {
      from: "2010-01-01",
      to: undefined,
      countries: ["EIRE"],
      segments: [],
      customerTypes: ["new", "returning"],
    };
    expect(readFilters(writeFilters(new URLSearchParams(), filters))).toEqual(filters);
  });

  it("maps to the API's parameter names", () => {
    expect(apiFilters({ countries: ["UK"], segments: [], customerTypes: ["new"] })).toEqual({
      from: undefined,
      to: undefined,
      country: ["UK"],
      segment: [],
      customer_type: ["new"],
    });
  });

  it("counts active filters, the date range as one", () => {
    expect(activeFilterCount({ countries: [], segments: [], customerTypes: [] })).toBe(0);
    expect(
      activeFilterCount({
        from: "2011-01-01",
        to: "2011-02-01",
        countries: ["UK", "France"],
        segments: ["Champions"],
        customerTypes: [],
      }),
    ).toBe(4);
  });

  it("toggles a value in a sorted list", () => {
    expect(toggle(["France"], "Austria")).toEqual(["Austria", "France"]);
    expect(toggle(["Austria", "France"], "France")).toEqual(["Austria"]);
  });
});

describe("date presets", () => {
  it("are relative to the last day of data, plus one per year", () => {
    const presets = datePresets(range);
    expect(presets.map((preset) => preset.id)).toEqual([
      "all",
      "12m",
      "90d",
      "30d",
      "2011",
      "2010",
      "2009",
    ]);
    expect(presets.find((preset) => preset.id === "12m")).toMatchObject({
      from: "2010-12-10",
      to: "2011-12-09",
    });
    expect(presets.find((preset) => preset.id === "30d")).toMatchObject({
      from: "2011-11-10",
      to: "2011-12-09",
    });
  });

  it("finds the preset matching the current range", () => {
    const presets = datePresets(range);
    expect(activePreset(presets, { countries: [], segments: [], customerTypes: [] })?.id).toBe(
      "all",
    );
    expect(
      activePreset(presets, {
        from: "2010-01-01",
        to: "2010-12-31",
        countries: [],
        segments: [],
        customerTypes: [],
      })?.id,
    ).toBe("2010");
    expect(
      activePreset(presets, { from: "2010-01-02", countries: [], segments: [], customerTypes: [] }),
    ).toBeUndefined();
  });
});
