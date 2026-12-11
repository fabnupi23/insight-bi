import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { KpiValue } from "../api/types";
import { META } from "../test/fake-api";
import { BarList } from "./BarList";
import { ChartCard, DataTable } from "./ChartCard";
import { Heatmap } from "./Heatmap";
import { LineChart } from "./LineChart";
import { SegmentedBar } from "./SegmentedBar";
import { StatTile } from "./StatTile";

const info = (id: string) => META.metrics.find((metric) => metric.id === id)!;

describe("LineChart", () => {
  const points = [
    { period: "2010-12-01", value: 400_000, partial: true },
    { period: "2011-01-01", value: 560_000, partial: false },
    { period: "2011-02-01", value: 500_000, partial: false },
    { period: "2011-03-01", value: 440_000, partial: true },
  ];

  it("labels the end of the line and fades partial buckets at both ends", () => {
    const { container } = render(
      <LineChart points={points} grain="month" unit="currency" label="Net revenue" />,
    );
    expect(screen.getByRole("img", { name: /Net revenue by month/ })).toBeInTheDocument();
    expect(container.querySelector(".end-label")).toHaveTextContent("£440k");
    expect(container.querySelectorAll(".series-line.partial")).toHaveLength(2);
    expect(container.querySelector(".series-dot.hollow")).not.toBeNull();
    expect(screen.getByText("Dec 2010")).toBeInTheDocument();
  });

  it("reads each bucket with the arrow keys", () => {
    render(<LineChart points={points} grain="month" unit="currency" label="Net revenue" />);
    const chart = screen.getByRole("img");
    fireEvent.focus(chart);
    expect(screen.getByRole("status")).toHaveTextContent("£440,000.00Mar 2011Partial month");
    fireEvent.keyDown(chart, { key: "Home" });
    expect(screen.getByRole("status")).toHaveTextContent("Dec 2010");
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent("£560,000.00Jan 2011");
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(screen.getByRole("status")).toHaveTextContent("Dec 2010");
    fireEvent.keyDown(chart, { key: "End" });
    expect(screen.getByRole("status")).toHaveTextContent("Mar 2011");
    fireEvent.keyDown(chart, { key: "Tab" });
    fireEvent.keyDown(chart, { key: "Escape" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("snaps the crosshair to the nearest bucket under the pointer", () => {
    render(<LineChart points={points} grain="month" unit="currency" label="Net revenue" />);
    const chart = screen.getByRole("img");
    fireEvent.pointerMove(chart, { clientX: 60 });
    expect(screen.getByRole("status")).toHaveTextContent("Dec 2010");
    fireEvent.pointerLeave(chart);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("handles a single point, gaps and an empty series", () => {
    const { container, rerender } = render(
      <LineChart
        points={[{ period: "2011-01-03", value: 3, partial: true }]}
        grain="week"
        unit="count"
        label="Orders"
      />,
    );
    expect(container.querySelector(".series-line.partial")).toBeNull();
    fireEvent.pointerMove(screen.getByRole("img"), { clientX: 100 });
    expect(screen.getByRole("status")).toHaveTextContent("Week of 3 Jan 2011");
    rerender(
      <LineChart
        points={[{ period: "2011-01-03", value: null, partial: false }]}
        grain="day"
        unit="count"
        label="Orders"
      />,
    );
    expect(container.querySelector(".end-label")).toBeNull();
    rerender(<LineChart points={[]} grain="day" unit="count" label="Orders" />);
    expect(screen.getByText("No data for this selection.")).toBeInTheDocument();
  });
});

describe("Heatmap", () => {
  const cells = [
    {
      row: 0,
      col: 0,
      intensity: 1,
      text: "100",
      tooltip: ["100% active", "Cohort Oct"] as [string, string],
    },
    { row: 0, col: 1, intensity: 0.2, text: "20", tooltip: ["20% active"] as [string] },
    { row: 1, col: 0, intensity: 0.5, tooltip: ["50% active"] as [string] },
  ];

  it("moves between cells with the arrow keys, clamped to the grid", () => {
    render(
      <Heatmap
        rows={["Oct", "Nov"]}
        cols={["M0", "+1"]}
        cells={cells}
        label="Retention"
        rowHeader="month"
        colHeader="offset"
        scale={["0%", "100%"]}
        maxCell={56}
      />,
    );
    const grid = screen.getByRole("img", { name: /Retention/ });
    fireEvent.focus(grid);
    expect(screen.getByRole("status")).toHaveTextContent("100% activeCohort Oct");
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent("20% active");
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    // (1, 1) has no value: no tooltip.
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    expect(screen.getByRole("status")).toHaveTextContent("50% active");
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    fireEvent.keyDown(grid, { key: "a" });
    expect(screen.getByRole("status")).toHaveTextContent("100% active");
    fireEvent.keyDown(grid, { key: "Escape" });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.blur(grid);
  });

  it("prints values in cells that fit and shows the tooltip on hover", () => {
    const { container } = render(
      <Heatmap
        rows={["Oct", "Nov"]}
        cols={["M0", "+1"]}
        cells={cells}
        label="Grid"
        rowHeader="r"
        colHeader="c"
        scale={["Low", "High"]}
        maxCell={56}
      />,
    );
    expect(container.querySelector(".cell-label.on-dark")).toHaveTextContent("100");
    fireEvent.pointerEnter(container.querySelectorAll("g")[1]!);
    expect(screen.getByRole("status")).toHaveTextContent("20% active");
    fireEvent.pointerLeave(screen.getByRole("img"));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders an empty state", () => {
    render(
      <Heatmap
        rows={[]}
        cols={[]}
        cells={[]}
        label="Grid"
        rowHeader="r"
        colHeader="c"
        scale={["0", "1"]}
      />,
    );
    expect(screen.getByText("No data for this selection.")).toBeInTheDocument();
  });
});

describe("SegmentedBar", () => {
  const format = (value: number) => `£${value}`;

  it("prints shares inside blocks that fit, amounts in the legend", () => {
    render(
      <SegmentedBar
        label="Revenue by type"
        format={format}
        parts={[
          { key: "a", label: "Returning", value: 90, slot: 2 },
          { key: "b", label: "New", value: 10, slot: 1 },
          { key: "c", label: "Guest", value: 0, slot: 3 },
        ]}
      />,
    );
    const blocks = screen.getAllByRole("listitem");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toHaveAccessibleName("Returning: £90, 90%");
    expect(blocks[0]).toHaveTextContent("90%");
    expect(screen.getByText("£10")).toBeInTheDocument();
    fireEvent.focus(blocks[1]!);
    expect(screen.getByRole("status")).toHaveTextContent("£10New · 10%");
    fireEvent.blur(blocks[1]!);
    fireEvent.pointerEnter(blocks[0]!);
    expect(screen.getByRole("status")).toHaveTextContent("Returning");
    fireEvent.pointerLeave(blocks[0]!);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders an empty state when nothing is positive", () => {
    render(
      <SegmentedBar
        label="Empty"
        format={format}
        parts={[{ key: "a", label: "A", value: -5, slot: 1 }]}
      />,
    );
    expect(screen.getByText("No data for this selection.")).toBeInTheDocument();
  });
});

describe("BarList", () => {
  const bars = [
    { key: "UK", label: "United Kingdom", value: 100, detail: "80% of net revenue" },
    { key: "FR", label: "France", value: 20 },
    { key: "__other__", label: "Other (3)", value: 5, muted: true, detail: "3 countries" },
  ];

  it("cross-filters through toggle buttons, never on the aggregated rest", async () => {
    const onSelect = vi.fn();
    render(
      <BarList
        label="Countries"
        bars={bars}
        format={(value) => String(value)}
        selected={["FR"]}
        onSelect={onSelect}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "United Kingdom: 100. Filter by this" }),
    );
    expect(onSelect).toHaveBeenCalledWith("UK");
    expect(screen.getByRole("button", { name: "France: 20. Remove filter" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("button", { name: /Other/ })).toBeNull();
    expect(screen.getByRole("button", { name: /United Kingdom/ })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("80% of net revenue");
  });

  it("shows details on hover for read-only bars", () => {
    render(<BarList label="Countries" bars={bars} format={(value) => String(value)} />);
    const other = screen.getByText("Other (3)").closest(".bar-row")!;
    fireEvent.pointerEnter(other);
    expect(screen.getByRole("status")).toHaveTextContent("3 countries");
    fireEvent.pointerLeave(other);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders an empty state", () => {
    render(<BarList label="Countries" bars={[]} format={String} />);
    expect(screen.getByText("No data for this selection.")).toBeInTheDocument();
  });
});

describe("ChartCard", () => {
  it("toggles between the chart and its table, and links the CSV", async () => {
    render(
      <ChartCard
        title="Revenue"
        subtitle="By month"
        chart={<p>chart body</p>}
        csvHref="/api/v1/x?format=csv"
        footnote="A note"
        className="wide"
        busy
        table={
          <DataTable
            caption="Values"
            rowKey={(row) => row.id}
            rows={[{ id: "a", value: 1 }]}
            columns={[{ key: "v", label: "Value", numeric: true, render: (row) => row.value }]}
          />
        }
      />,
    );
    expect(screen.getByRole("figure", { name: "Revenue" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("link", { name: "Download CSV" })).toHaveAttribute(
      "href",
      "/api/v1/x?format=csv",
    );
    await userEvent.click(screen.getByRole("button", { name: "Show table" }));
    expect(screen.getByRole("table", { name: "Values" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Value" })).toHaveClass("numeric");
    await userEvent.click(screen.getByRole("button", { name: "Show chart" }));
    expect(screen.getByText("chart body")).toBeInTheDocument();
  });
});

describe("StatTile", () => {
  const kpi = (change: number | null): KpiValue => ({
    metric: "return_rate",
    value: 0.048,
    previous: 0.025,
    change,
  });

  it("colours the change by whether it is good news, with an arrow and sign", () => {
    const { container, rerender } = render(
      <StatTile
        kpi={kpi(0.91)}
        metric={info("return_rate")}
        comparison="previous_period"
        coverage="full"
      />,
    );
    expect(container.querySelector(".delta")).toHaveClass("bad");
    expect(container.querySelector(".delta")).toHaveTextContent("▲ +91% vs previous period");
    expect(screen.getByText("Before: 2.5%")).toBeInTheDocument();
    rerender(
      <StatTile
        kpi={kpi(-0.2)}
        metric={info("return_rate")}
        comparison="previous_year"
        coverage="full"
      />,
    );
    expect(container.querySelector(".delta")).toHaveClass("good");
    rerender(
      <StatTile
        kpi={kpi(0)}
        metric={info("return_rate")}
        comparison="previous_year"
        coverage="full"
      />,
    );
    expect(container.querySelector(".delta")).toHaveClass("neutral");
  });

  it("explains a missing change and hides it when not comparing", () => {
    const { container, rerender } = render(
      <StatTile
        hero
        kpi={kpi(null)}
        metric={info("return_rate")}
        comparison="previous_year"
        coverage="partial"
      />,
    );
    expect(screen.getByText("Comparison period only partly covered")).toBeInTheDocument();
    rerender(
      <StatTile
        kpi={kpi(null)}
        metric={info("return_rate")}
        comparison="previous_year"
        coverage="none"
      />,
    );
    expect(screen.getByText("No data for the comparison period")).toBeInTheDocument();
    rerender(
      <StatTile
        kpi={kpi(null)}
        metric={info("return_rate")}
        comparison="previous_year"
        coverage={undefined}
      />,
    );
    expect(screen.getByText("No comparison")).toBeInTheDocument();
    rerender(
      <StatTile
        kpi={kpi(0.5)}
        metric={info("return_rate")}
        comparison="none"
        coverage={undefined}
      />,
    );
    expect(container.querySelector(".delta")).toBeNull();
    expect(container.querySelector(".stat-previous")).toBeNull();
  });
});
