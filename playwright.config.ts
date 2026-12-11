import { defineConfig, devices } from "@playwright/test";
import { config } from "dotenv";

/**
 * End-to-end tests: the production builds of the API and the web app, against a database of
 * their own loaded with the fixture workbook (every expected number is hand-computed in
 * apps/api/tests/support/fixture-expectations.ts). The web app is served by `vite preview`
 * with the same Content-Security-Policy nginx sends in production.
 */
config({ path: "apps/api/.env", quiet: true });

const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl)
  throw new Error(
    "Set E2E_DATABASE_URL (a database whose name ends in _e2e) to run the end-to-end tests.",
  );
// The fixture load replaces the published data: never point it at a real database.
if (!new URL(databaseUrl).pathname.endsWith("_e2e"))
  throw new Error("E2E_DATABASE_URL must name a database ending in _e2e.");

const API_PORT = 3211;
const WEB_PORT = 4173;
const CI = Boolean(process.env.CI);
const channel = process.env.PLAYWRIGHT_CHANNEL;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    locale: "en-GB",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    ...(channel ? { channel } : {}),
    viewport: { width: 1360, height: 900 },
  },
  webServer: [
    {
      command:
        "npm run build -w apps/api && npm run ingest -w apps/api -- --fixture && npm run start -w apps/api",
      url: `http://localhost:${API_PORT}/health`,
      env: {
        DATABASE_URL: databaseUrl,
        PORT: String(API_PORT),
        NODE_ENV: "production",
        LOG_LEVEL: "warn",
      },
      reuseExistingServer: !CI,
      timeout: 180_000,
    },
    {
      command: `npm run build -w apps/web && npm run preview -w apps/web -- --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      env: { VITE_API_PROXY: `http://localhost:${API_PORT}` },
      reuseExistingServer: !CI,
      timeout: 180_000,
    },
  ],
});
