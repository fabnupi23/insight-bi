# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-10

### Added

- Ingestion pipeline for UCI Online Retail II: download with SHA-256 verification, streaming
  XLSX reader, `COPY` into staging, seven ordered data-quality rules with a conservation check,
  star schema built in a shadow schema and published by an atomic swap with a data version.
- Fixture workbook (20 lines, one case per rule) with hand-computed expectations, used by the
  test suites, the end-to-end tests and CI.
- Metric layer with ten metrics and explicit additivity per grain; RFM segmentation with
  deterministic percentile scores; new / returning / guest customer types.
- Read-only aggregation API (`/meta`, `/kpis`, `/timeseries`, `/breakdown`, `/cohorts`,
  `/segments`, `/data-quality`): strict validation, comparison periods with coverage, ETag
  revalidation, LRU cache keyed by data version, CSV export, OpenAPI 3.1 and Swagger UI, rate
  limiting and query timeouts.
- React dashboards: Overview, Customers (cohort retention, RFM), Products, Data quality and a
  printable Report; filters and page state in the URL; cross-filtering from charts; keyboard
  reading and table views for every chart; light and dark themes; strict CSP.
- Docker images (non-root) for the API and the dashboards (nginx), docker compose stack with
  migration and ingest jobs, and a GitHub Actions pipeline (lint, format, types, audit, API tests
  on Node 22 and 24, web tests, Playwright, Docker smoke test).
