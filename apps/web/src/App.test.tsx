import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "./test/render";

const last = (calls: URLSearchParams[]) => calls.at(-1)!;

describe("Overview", () => {
  it("shows the headline metrics, the trend and both breakdowns", async () => {
    const { api } = renderApp("/");
    expect(await screen.findByText("£9,370,176")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByText("18.9k")).toBeInTheDocument();
    expect(screen.getByText(/compared with 10 Dec 2009 – 9 Dec 2010/)).toBeInTheDocument();
    expect(await screen.findByRole("figure", { name: "Net revenue by month" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Faded: Dec 2010, Dec 2011 are only partly inside the selected period or the data.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /United Kingdom: £7.9m/ }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("list", { name: "Orders by customer type" }),
    ).toBeInTheDocument();
    // The attribution names the dataset and its licence.
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Licensed CC BY 4.0");
    expect(screen.getByRole("link", { name: "doi.org/10.24432/C5CG6D" })).toBeInTheDocument();
    expect(last(api.calls("/kpis")).get("compare")).toBe("previous_period");
  });

  it("cross-filters every view from a country bar, through the URL", async () => {
    const { user, api, location } = renderApp("/");
    await user.click(await screen.findByRole("button", { name: /France: £4m/ }));
    await waitFor(() => expect(location()).toBe("/?country=France"));
    await waitFor(() => expect(last(api.calls("/kpis")).getAll("country")).toEqual(["France"]));
    expect(last(api.calls("/timeseries")).getAll("country")).toEqual(["France"]);
    expect(screen.getByRole("list", { name: "Active filters" })).toHaveTextContent("France");
    // Navigation keeps the slice.
    expect(screen.getByRole("link", { name: "Products" })).toHaveAttribute(
      "href",
      "/products?country=France",
    );
    expect(screen.getByRole("link", { name: "Data quality" })).toHaveAttribute("href", "/quality");
  });

  it("changes comparison, metric and grain as page parameters", async () => {
    const { user, api, location } = renderApp("/");
    await screen.findByText("£9,370,176");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Compare with" }),
      "previous_year",
    );
    expect(await screen.findAllByText("Comparison period only partly covered")).not.toHaveLength(0);
    await user.selectOptions(screen.getByRole("combobox", { name: "Compare with" }), "none");
    await waitFor(() => expect(screen.queryByText(/compared with/)).toBeNull());
    await user.selectOptions(screen.getByRole("combobox", { name: "Metric" }), "orders");
    await user.selectOptions(screen.getByRole("combobox", { name: "Grain" }), "week");
    await waitFor(() => expect(location()).toBe("/?compare=none&metric=orders&grain=week"));
    expect(last(api.calls("/timeseries")).get("metric")).toBe("orders");
    expect(last(api.calls("/timeseries")).get("grain")).toBe("week");
    const trendCard = screen.getByRole("figure", { name: "Orders by week" });
    expect(within(trendCard).getByRole("link", { name: "Download CSV" })).toHaveAttribute(
      "href",
      "/api/v1/timeseries?metric=orders&grain=week&format=csv",
    );
  });

  it("ignores page parameters outside their allowed values", async () => {
    const { api } = renderApp("/?metric=drop_table&grain=year&compare=whenever");
    await screen.findByText("£9,370,176");
    expect(last(api.calls("/timeseries")).get("metric")).toBe("net_revenue");
    expect(last(api.calls("/timeseries")).get("grain")).toBe("month");
    expect(last(api.calls("/kpis")).get("compare")).toBe("previous_period");
  });

  it("offers every chart as a table", async () => {
    const { user } = renderApp("/");
    const trend = await screen.findByRole("figure", { name: "Net revenue by month" });
    await within(trend).findByRole("img");
    await user.click(within(trend).getByRole("button", { name: "Show table" }));
    expect(
      within(trend).getByRole("row", { name: "Dec 2010 £400,000.00 Partial" }),
    ).toBeInTheDocument();
    expect(within(trend).getByRole("row", { name: "Mar 2011 – Yes" })).toBeInTheDocument();
    const countries = screen.getByRole("figure", { name: "Net revenue by country" });
    await user.click(within(countries).getByRole("button", { name: "Show table" }));
    expect(
      within(countries).getByRole("row", { name: "Other (29) £309,200 3%" }),
    ).toBeInTheDocument();
  });

  it("shows the customer-type table with orders", async () => {
    const { user } = renderApp("/");
    const card = await screen.findByRole("figure", { name: "Customer types" });
    await within(card).findByRole("list", { name: "Net revenue by customer type" });
    await user.click(within(card).getByRole("button", { name: "Show table" }));
    const table = within(card).getByRole("table");
    expect(
      within(table).getByRole("row", { name: /Returning £7,300,000 78%/ }),
    ).toBeInTheDocument();
  });
});

describe("Filter bar", () => {
  it("applies presets, a custom range and clears them", async () => {
    const { user, location, api } = renderApp("/");
    const period = await screen.findByRole("combobox", { name: "Period" });
    await user.selectOptions(period, "12m");
    await waitFor(() => expect(location()).toBe("/?from=2010-12-10&to=2011-12-09"));
    expect(
      within(screen.getByRole("list", { name: "Active filters" })).getByText("Last 12 months"),
    ).toBeInTheDocument();

    await user.selectOptions(period, "custom");
    // A native date input: set its value the way the browser's picker does.
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2011-01-01" } });
    await waitFor(() => expect(location()).toContain("from=2011-01-01"));
    await waitFor(() => expect(last(api.calls("/kpis")).get("from")).toBe("2011-01-01"));
    expect(screen.getByText("1 Jan 2011 – 9 Dec 2011")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove date range" }));
    await waitFor(() => expect(location()).toBe("/"));
  });

  it("filters by checklists, searches long lists and removes chips", async () => {
    const { user, location } = renderApp("/");
    await screen.findByText("£9,370,176");
    await user.click(screen.getByText("Countries"));
    await user.type(screen.getByRole("searchbox", { name: "Search countries" }), "ger");
    expect(screen.queryByRole("checkbox", { name: /France/ })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /Germany/ }));
    await user.clear(screen.getByRole("searchbox", { name: "Search countries" }));
    await user.type(screen.getByRole("searchbox", { name: "Search countries" }), "zzz");
    expect(screen.getByText("No match")).toBeInTheDocument();

    await user.click(screen.getByText("Segments"));
    await user.click(screen.getByRole("checkbox", { name: "At risk" }));
    await user.click(screen.getByText("Customer type"));
    await user.click(screen.getByRole("checkbox", { name: "Guest" }));
    await waitFor(() =>
      expect(location()).toBe("/?country=Germany&segment=At+risk&customer_type=guest"),
    );

    await user.click(screen.getByRole("button", { name: "Remove guest customers" }));
    await user.click(screen.getByRole("button", { name: "Remove At risk" }));
    await waitFor(() => expect(location()).toBe("/?country=Germany"));
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(location()).toBe("/"));
  });

  it("is hidden on the data quality page", async () => {
    renderApp("/quality");
    expect(await screen.findByRole("heading", { name: "Data quality" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Filters" })).toBeNull();
  });
});

describe("Customers", () => {
  it("shows cohorts, segments and which filters do not apply", async () => {
    const { user, location } = renderApp("/customers?customer_type=new&from=2011-10-01");
    expect(await screen.findByRole("img", { name: /Cohort retention/ })).toBeInTheDocument();
    expect(screen.getByText("Oct 2011 (221)")).toBeInTheDocument();
    expect(screen.getByText(/Dec 2011 is a partial month/)).toBeInTheDocument();
    expect(screen.getByText("Not applied here: customer type.")).toBeInTheDocument();
    expect(await screen.findByText("Not applied here: dates, customer type.")).toBeInTheDocument();
    expect(screen.getByText(/"No purchases": customers whose only orders/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /recency and frequency/ })).toBeInTheDocument();
    expect(screen.getByText("719")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Champions: 796/ }));
    await waitFor(() => expect(location()).toContain("segment=Champions"));

    const cohortCard = screen.getByRole("figure", { name: "Monthly cohort retention" });
    await user.click(within(cohortCard).getByRole("button", { name: "Show table" }));
    expect(
      within(cohortCard).getByRole("row", { name: /Oct 2011 221 \+1 60 27%/ }),
    ).toBeInTheDocument();
    const segmentCard = screen.getByRole("figure", { name: "Customers by RFM segment" });
    await user.click(within(segmentCard).getByRole("button", { name: "Show table" }));
    expect(
      within(segmentCard).getByRole("row", { name: /No purchases 23 0% – 0 -£52.20/ }),
    ).toBeInTheDocument();
    const gridCard = screen.getByRole("figure", { name: "Recency × frequency" });
    await user.click(within(gridCard).getByRole("button", { name: "Show table" }));
    expect(within(gridCard).getAllByRole("row")).toHaveLength(4);
  });
});

describe("Products", () => {
  it("ranks products and explains why the rest is not summed for orders", async () => {
    const { user, api } = renderApp("/products?metric=orders");
    expect(
      await screen.findByRole("heading", { name: "Top 20 products by orders" }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/The other 4,736 products are not summed/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show table" }));
    expect(screen.getByRole("row", { name: /Other \(4,736\) Not additive –/ })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Rank by" }), "net_revenue");
    await user.selectOptions(screen.getByRole("combobox", { name: "Show" }), "50");
    expect(
      await screen.findByText(/The other 4,736 products: £15,000 \(80%\)/),
    ).toBeInTheDocument();
    expect(last(api.calls("/breakdown")).get("limit")).toBe("50");
    expect(last(api.calls("/breakdown")).get("dimension")).toBe("product");
  });
});

describe("Data quality", () => {
  it("shows the published load, excluded rows, samples and history", async () => {
    const { user } = renderApp("/quality");
    expect(await screen.findByText("1,067,371")).toBeInTheDocument();
    expect(screen.getByText("46,117")).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Share of rows loaded" })).toHaveAttribute(
      "aria-valuenow",
      "96",
    );
    expect(screen.getByText(/run #7 · 2026-12-01 09:58:41 UTC · took 79 s/)).toBeInTheDocument();
    expect(screen.getByText("a".repeat(64))).toBeInTheDocument();

    await user.click(screen.getByText("Sheet overlap", { selector: "summary" }));
    expect(screen.getByRole("cell", { name: "536365" })).toBeInTheDocument();

    const history = screen.getByRole("region", { name: "Load history" });
    expect(
      within(history).getByRole("row", { name: /#6 Failed Fixture .* running – –/ }),
    ).toBeInTheDocument();
    expect(
      within(history).getByRole("row", { name: /#7 Succeeded UCI dataset/ }),
    ).toBeInTheDocument();

    const rules = screen.getByRole("figure", { name: "Rows excluded per rule" });
    await user.click(within(rules).getByRole("button", { name: "Show table" }));
    expect(within(rules).getByRole("row", { name: /Sale Accepted 1,000,000/ })).toBeInTheDocument();
  });
});

describe("Report", () => {
  it("lays out the slice for printing", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const { user, api } = renderApp("/report?country=France&segment=Champions&customer_type=new");
    expect(await screen.findByRole("heading", { name: "Sales report" })).toBeInTheDocument();
    expect(
      screen.getByText(/Countries: France · Segments: Champions · Customer types: New/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No complete comparison period in the data (same period last year)"),
    ).toBeInTheDocument();
    const rows = within(screen.getAllByRole("table")[0]!).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Net revenue");
    expect(rows[2]).toHaveTextContent("Gross revenue");
    expect(screen.getByText("Faded: partial months (Dec 2010, Dec 2011).")).toBeInTheDocument();
    expect(
      screen.getByText(/C5CG6D\. Licensed CC BY 4\.0\. Dataset version 3\./),
    ).toBeInTheDocument();
    expect(last(api.calls("/kpis")).get("compare")).toBe("previous_year");
    await user.click(screen.getByRole("button", { name: "Print or save as PDF" }));
    expect(print).toHaveBeenCalled();
  });
});

describe("Errors and shell", () => {
  it("explains how to load data when none is published", async () => {
    renderApp("/", { "/meta": { status: 503, code: "no_data", message: "No data" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("No data loaded yet");
    expect(screen.getByRole("alert")).toHaveTextContent("npm run ingest -- --fixture");
  });

  it("reports invalid filters", async () => {
    renderApp("/", {
      "/kpis": { status: 400, code: "validation_error", message: "from must not be after to" },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("These filters are not valid");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "from must not be after to. Clear the filters",
    );
  });

  it("reports any other failure per page", async () => {
    renderApp("/products", { "/breakdown": { status: 500 } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Request failed (500) Try again in a moment.",
    );
  });

  it.each([
    ["/customers", "/cohorts"],
    ["/quality", "/data-quality"],
    ["/report", "/segments"],
  ])("shows an error notice on %s when %s fails", async (path, endpoint) => {
    renderApp(path, { [endpoint]: { status: 500, code: "internal_error", message: "Boom" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("shows a not-found page", async () => {
    renderApp("/nowhere");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the overview" })).toHaveAttribute("href", "/");
  });

  it("cycles and remembers the theme", async () => {
    localStorage.setItem("insightbi-theme", "dark");
    const { user } = renderApp("/quality");
    const toggle = screen.getByRole("button", { name: "Theme: dark. Change theme" });
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    await user.click(toggle);
    expect(document.documentElement).not.toHaveAttribute("data-theme");
    expect(localStorage.getItem("insightbi-theme")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Theme: system. Change theme" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(localStorage.getItem("insightbi-theme")).toBe("light");
  });
});
