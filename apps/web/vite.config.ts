/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the Vite server proxies /api to the API, so the browser sees one origin
// exactly as it does behind nginx in Docker.
const apiTarget = process.env.VITE_API_PROXY ?? "http://localhost:3000";
const proxy = { "/api": { target: apiTarget, changeOrigin: false } };

// Same policy nginx sends in production (apps/web/nginx.conf); `vite preview` uses it too,
// so the end-to-end tests run the built app under the real Content-Security-Policy.
// No 'unsafe-inline' anywhere: chart geometry is set through the CSSOM, which CSP allows.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; " +
  "frame-ancestors 'none'; form-action 'self'";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 4173, headers: { "Content-Security-Policy": CSP }, proxy },
  // One chunk on purpose: ~600 kB minified / ~180 kB gzip, of which react-dom, react-router
  // and TanStack Query are the bulk (app code and d3 are ~15%). Route splitting would barely
  // shrink the first load and would add a request per page, so the limit is raised instead.
  build: { sourcemap: true, chunkSizeWarningLimit: 650 },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["src/test/setup.ts"],
    css: false,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/main.tsx", "src/test/**", "src/**/*.test.{ts,tsx}"],
      reporter: ["text", "lcov"],
      thresholds: { lines: 80, statements: 80, functions: 75, branches: 70 },
    },
  },
});
