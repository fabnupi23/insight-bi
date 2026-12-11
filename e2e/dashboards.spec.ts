import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

/**
 * The dashboards against the fixture data. Expected values come from the hand-computed
 * table in apps/api/tests/support/fixture-expectations.ts (net revenue £187.68, 8 orders,
 * France £37.18, ...). Every test also fails on a console error or a CSP violation.
 */

declare global {
  interface Window {
    __cspViolations: string[];
  }
}

const problems = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const found: string[] = [];
  problems.set(page, found);
  page.on("console", (message) => {
    if (message.type() === "error") found.push(message.text());
  });
  page.on("pageerror", (error) => found.push(error.message));
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push(`${event.violatedDirective}: ${event.blockedURI}`);
    });
  });
});

test.afterEach(async ({ page }) => {
  const violations =
    (await page.evaluate(() => window.__cspViolations).catch(() => undefined)) ?? [];
  expect(violations, "Content-Security-Policy violations").toEqual([]);
  expect(problems.get(page), "console errors").toEqual([]);
});

test("overview shows the fixture's headline numbers and charts", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  const kpis = page.getByRole("region", { name: "Overview" });
  await expect(kpis.getByText("£188", { exact: true })).toBeVisible();
  await expect(kpis.getByText("1 Dec 2010 – 5 Mar 2011")).toBeVisible();
  await expect(page.getByRole("img", { name: /Net revenue by month/ })).toBeVisible();
  await expect(
    page.getByText("Faded: Mar 2011 is only partly inside the selected period or the data."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "United Kingdom: £125. Filter by this" }),
  ).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText("Data: InsightBI fixture workbook");
});

test("a country bar filters every view, and the URL keeps the slice", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /France: £37/ }).click();
  await expect(page).toHaveURL(/\?country=France$/);
  const kpis = page.getByRole("region", { name: "Overview" });
  await expect(kpis.getByText("£37.18", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Active filters" })).toContainText("France");

  await page.reload();
  await expect(kpis.getByText("£37.18", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Products" }).click();
  await expect(page).toHaveURL(/\/products\?country=France$/);
  await page.getByRole("button", { name: "Remove France" }).click();
  await expect(page).toHaveURL(/\/products$/);
});

test("the trend chart reads out each month from the keyboard", async ({ page }) => {
  await page.goto("/");
  const chart = page.getByRole("img", { name: /Net revenue by month/ });
  await chart.focus();
  const tooltip = page.locator(".chart .tooltip");
  await expect(tooltip).toContainText("£20.28");
  await expect(tooltip).toContainText("Partial month");
  await page.keyboard.press("Home");
  await expect(tooltip).toContainText("£111.84");
  await expect(tooltip).toContainText("Dec 2010");
});

test("charts have a table view and a CSV download of the same slice", async ({ page }) => {
  await page.goto("/products");
  const card = page.getByRole("figure", { name: /Top 20 products/ });
  await card.getByRole("button", { name: "Show table" }).click();
  await expect(
    card.getByRole("row", { name: "ASSORTED COLOUR BIRD ORNAMENT (84879) £90.78 48.4%" }),
  ).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    card.getByRole("link", { name: "Download CSV" }).click(),
  ]);
  const csv = await readFile(await download.path(), "utf8");
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv).toContain("84879");
  expect(csv).toContain("\r\n");
});

test("customers: cohorts and RFM segments", async ({ page }) => {
  await page.goto("/customers");
  await expect(page.getByText("Dec 2010 (2)")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Loyal customers: 1. Filter by this" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Hibernating: 1. Filter by this" }).click();
  await expect(page).toHaveURL(/segment=Hibernating/);
});

test("data quality traces every source row", async ({ page }) => {
  await page.goto("/quality");
  const summary = page.getByRole("region", { name: "Published load" });
  await expect(summary.getByText("20", { exact: true })).toBeVisible();
  await expect(summary.getByText("12", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Filters" })).toHaveCount(0);
  // Rules that caught one row each in the fixture, in pipeline order.
  await expect(page.getByRole("list", { name: "Rows excluded per rule" })).toContainText(
    "Stock adjustment",
  );
  await expect(page.getByRole("list", { name: "Rows excluded per rule" })).toContainText(
    "Invalid return",
  );
});

test("the report lays out the slice for printing", async ({ page }) => {
  await page.goto("/report?country=United+Kingdom");
  await expect(page.getByRole("heading", { name: "Sales report" })).toBeVisible();
  await expect(page.getByText("Countries: United Kingdom")).toBeVisible();
  await expect(page.getByRole("row", { name: /Net revenue £125.00/ })).toBeVisible();
});

test("the API revalidates with ETags", async ({ request }) => {
  const first = await request.get("/api/v1/kpis?metric=net_revenue");
  expect(first.status()).toBe(200);
  expect(first.headers()["x-data-version"]).toBeTruthy();
  const etag = first.headers()["etag"];
  expect(etag).toMatch(/^W\//);
  const second = await request.get("/api/v1/kpis?metric=net_revenue", {
    headers: { "If-None-Match": etag! },
  });
  expect(second.status()).toBe(304);
});
