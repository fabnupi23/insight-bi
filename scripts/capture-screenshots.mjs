// Captures the README screenshots from a running stack (real UCI data loaded).
//
//   BASE_URL=http://localhost:5173 node scripts/capture-screenshots.mjs
//
// Options: BASE_URL (default http://localhost:8080, the docker compose web port),
// PLAYWRIGHT_CHANNEL (e.g. msedge to use an installed browser instead of Playwright's).
// Fails if any page logs a console error or a Content-Security-Policy violation.
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const base = process.env.BASE_URL ?? "http://localhost:8080";
const out = fileURLToPath(new URL("../docs/screenshots/", import.meta.url));
const year = "from=2010-12-10&to=2011-12-09";
const shots = [
  { name: "overview", path: `/?${year}`, theme: "light" },
  { name: "overview-dark", path: `/?${year}`, theme: "dark" },
  { name: "customers", path: "/customers?from=2010-12-01&to=2011-12-09", theme: "light" },
  { name: "products", path: `/products?${year}`, theme: "light" },
  { name: "data-quality", path: "/quality", theme: "light" },
  { name: "report", path: `/report?${year}`, theme: "light" },
];

await mkdir(out, { recursive: true });
const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {},
);
const errors = [];
try {
  for (const shot of shots) {
    const context = await browser.newContext({
      viewport: { width: 1360, height: 900 },
      colorScheme: shot.theme,
      locale: "en-GB",
    });
    const page = await context.newPage();
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`${shot.name}: ${message.text()}`);
    });
    page.on("pageerror", (error) => errors.push(`${shot.name}: ${error.message}`));
    await page.goto(base + shot.path);
    await page.waitForLoadState("networkidle");
    await page
      .locator(".loading")
      .first()
      .waitFor({ state: "detached" })
      .catch(() => undefined);
    await page.screenshot({ path: `${out}${shot.name}.png`, fullPage: true });
    console.log(`docs/screenshots/${shot.name}.png`);
    await context.close();
  }
} finally {
  await browser.close();
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
