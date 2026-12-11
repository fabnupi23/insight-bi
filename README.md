# InsightBI

[![CI](https://github.com/fabnupi23/insight-bi/actions/workflows/ci.yml/badge.svg)](https://github.com/fabnupi23/insight-bi/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-22%20%7C%2024-339933)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-336791)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

Business intelligence dashboards over a **real retail dataset**: a reproducible ELT pipeline
into a PostgreSQL star schema, a metric layer exposed through aggregation APIs, and
interactive React dashboards with filtering, segmentation, cohorts and printable reports.

The data is the [UCI Online Retail II](https://doi.org/10.24432/C5CG6D) dataset
(1,067,371 invoice lines from a UK online retailer, Dec 2009 – Dec 2011, CC BY 4.0). It is
downloaded and checksum-verified on demand, never committed.

![Overview dashboard](docs/screenshots/overview.png)

## Objectives

- Show the full path from a messy source file to trustworthy numbers on a dashboard:
  ingestion, data-quality rules, modelling, metric definitions, APIs and visualization.
- Make every number traceable: each source row gets exactly one recorded outcome, and every
  rejected row keeps its sheet and row number.
- Keep dashboards fast on a million rows without a cache warm-up or a separate OLAP engine.
- Treat the frontend as a product: URL-shareable state, keyboard-readable charts, a table view
  for every chart, light and dark themes, a strict Content-Security-Policy.

## Features

| Area                | What it does                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ingestion**       | Streams the 45 MB XLSX (no full in-memory parse), `COPY`s it to staging, classifies every row, builds the star schema in a shadow schema and swaps it in atomically. |
| **Data quality**    | Seven ordered rules (sheet overlap, unparseable, duplicates, non-merchandise, invalid price, stock adjustment, invalid return), all counted and sampled.             |
| **Metric layer**    | Ten metrics defined once (net / gross revenue, returns, return rate, orders, AOV, units, active / new customers, returning share) with explicit additivity.          |
| **Aggregation API** | `/kpis`, `/timeseries`, `/breakdown`, `/cohorts`, `/segments`, `/data-quality`, `/meta`: strict validation, ETag revalidation, LRU cache, CSV export, OpenAPI docs.  |
| **Comparisons**     | Previous period or same period last year, with coverage reporting: a change is only shown when the comparison period is fully inside the data.                       |
| **Dashboards**      | Overview (KPIs, trend, country and customer-type splits), Customers (cohort retention, RFM segments), Products, Data quality, printable Report.                      |
| **Filtering**       | Date presets relative to the data, custom ranges, countries, RFM segments, customer types; click a bar to cross-filter. All state lives in the URL.                  |
| **Segmentation**    | RFM scoring (percentile ranks, deterministic under ties) into ten segments; new / returning / guest customer types.                                                  |

| Customers                                    | Products                                   |
| -------------------------------------------- | ------------------------------------------ |
| ![Customers](docs/screenshots/customers.png) | ![Products](docs/screenshots/products.png) |

| Data quality                                       | Dark theme                                        |
| -------------------------------------------------- | ------------------------------------------------- |
| ![Data quality](docs/screenshots/data-quality.png) | ![Dark theme](docs/screenshots/overview-dark.png) |

## Architecture

```mermaid
flowchart LR
  UCI[(UCI Online Retail II<br/>XLSX, SHA-256 pinned)] -->|download + verify| CLI
  subgraph Ingestion [ingest CLI / compose job]
    CLI[Streaming XLSX reader] -->|COPY| STG[(staging.raw_sales)]
    STG --> RULES[Quality rules<br/>one outcome per row]
    RULES --> BUILD[(mart_build<br/>star schema)]
    BUILD -->|atomic swap<br/>data_version + 1| MART[(mart)]
  end
  subgraph API [Express API, read-only]
    MART --> Q[Metric layer<br/>Kysely + SQL]
    Q --> CACHE[ETag + LRU]
    CACHE --> R[/api/v1/*  JSON or CSV/]
  end
  subgraph Web [React dashboards]
    R --> TQ[TanStack Query] --> UI[Charts, filters in the URL]
  end
  NGINX[nginx<br/>static + /api proxy + CSP] --- UI
```

```mermaid
erDiagram
  fact_orders ||--o{ fact_sales : "invoice_no"
  dim_customer ||--o{ fact_orders : "customer_id"
  dim_date ||--o{ fact_orders : "date_key"
  dim_product ||--o{ fact_sales : "stock_code"
  dim_date ||--o{ fact_sales : "date_key"
  dim_customer ||--o{ customer_months : "customer_id"
  fact_orders {
    text invoice_no PK
    text order_type "sale | return"
    date date_key
    text customer_id "null = guest"
    text country
    numeric amount
    text customer_type "new | returning | guest"
    text segment "RFM"
  }
  fact_sales {
    text invoice_no PK
    text stock_code PK
    integer quantity
    numeric amount
    integer source_lines
  }
  dim_customer {
    text customer_id PK
    integer r_score
    integer f_score
    integer m_score
    text segment
    date cohort_month
  }
```

Key decisions, each explained in [docs/architecture.md](docs/architecture.md):

- **Shadow build + atomic swap**: dashboards always read a complete dataset; a failed load
  never replaces published data.
- **Two fact grains**: one row per order (KPIs, segments) and one per order × product
  (product rankings). Filters are order attributes copied onto both, so no query needs a join
  to filter.
- **Additivity is explicit**: "orders" summed over products double-counts multi-product
  orders, so totals for non-additive metrics come from the order grain and the "Other" bucket
  is reported as not summable instead of being wrong.
- **Date ranges are clamped to the data**, and partial buckets are flagged and drawn faded, so
  a short month never reads as a drop.
- **Cache keys include the data version**: publishing a dataset invalidates everything at
  once; nothing is served stale.

## Measured results (real dataset)

Measured on a 16 GB laptop, PostgreSQL 17, the full UCI dataset:

| Measure                                          | Result                        |
| ------------------------------------------------ | ----------------------------- |
| Full ingestion (parse, COPY, rules, build, swap) | 77–79 s                       |
| Rows read → loaded                               | 1,067,371 → 1,021,254 (95.7%) |
| Orders / customers / products                    | 46,921 / 5,875 / 4,738        |
| `/kpis` (all ten metrics, one year)              | ~0.11 s                       |
| `/breakdown` by country                          | ~0.09 s                       |
| `/breakdown` by product (net revenue / orders)   | ~0.25 s / ~0.52 s             |
| Repeat request (LRU hit) / revalidation          | ~4 ms / `304 Not Modified`    |

The exclusion counts per rule are in [docs/data-quality.md](docs/data-quality.md).

## Technologies

| Layer     | Stack                                                                                       |
| --------- | ------------------------------------------------------------------------------------------- |
| Database  | PostgreSQL 17 (star schema, `COPY`, window functions, `percent_rank`, advisory locks)       |
| Backend   | Node.js 22/24, TypeScript, Express 5, Kysely, `pg`, Zod 4, pino, helmet, express-rate-limit |
| Ingestion | Streaming XLSX (yauzl + saxes), `pg-copy-streams`                                           |
| Frontend  | React 19, TypeScript, Vite, React Router, TanStack Query, d3-scale / d3-shape               |
| Testing   | Vitest, Supertest, Testing Library, Playwright                                              |
| Delivery  | Docker (multi-stage, non-root), docker compose, nginx, GitHub Actions                       |

## Getting started

### With Docker (recommended)

```bash
git clone https://github.com/fabnupi23/insight-bi.git
cd insight-bi
cp .env.docker.example .env          # set POSTGRES_PASSWORD (e.g. openssl rand -hex 16)
docker compose up -d --build         # db, migrations, API, dashboards
docker compose run --rm ingest --fixture   # a small hand-built dataset, in seconds
docker compose run --rm ingest             # or the real dataset (~45 MB download, 1–2 min)
```

Open <http://localhost:8080>. The API documentation is served at
<http://localhost:8080/api/docs>.

### Locally

Requirements: Node.js 22+ and PostgreSQL 17.

```bash
npm ci
cp .env.example apps/api/.env        # point DATABASE_URL at your database
npm run ingest -- --fixture        # or without --fixture for the real dataset
npm run dev:api                      # http://localhost:3000
VITE_API_PROXY=http://localhost:3000 npm run dev:web   # http://localhost:5173
```

The ingestion is the only writer: dashboards are read-only and need no login.
[CONTRIBUTING.md](CONTRIBUTING.md) covers a throwaway local PostgreSQL cluster.

## API

Base path `/api/v1`, all `GET`, OpenAPI 3.1 at `/api/openapi.json` (Swagger UI at `/api/docs`).

| Endpoint        | Purpose                                                                      |
| --------------- | ---------------------------------------------------------------------------- |
| `/meta`         | Data range, version, source and licence, filter values, metric catalog       |
| `/kpis`         | Metric values for a slice, optionally against a comparison period            |
| `/timeseries`   | One metric by day, week or month, with partial buckets flagged               |
| `/breakdown`    | Top N of a dimension (country, segment, customer type, product) plus "Other" |
| `/cohorts`      | Monthly acquisition cohorts and their retention                              |
| `/segments`     | RFM segments and the recency × frequency grid                                |
| `/data-quality` | The published load: rule counts, samples, load history                       |

```bash
curl "http://localhost:8080/api/v1/kpis?from=2011-01-01&to=2011-06-30&country=France&compare=previous_year"
curl "http://localhost:8080/api/v1/breakdown?dimension=product&metric=units&limit=10&format=csv"
```

Every filter is shared by all endpoints: `from`, `to`, `country` (repeatable), `segment`,
`customer_type`. Unknown parameters are rejected with `400`. Full reference:
[docs/api.md](docs/api.md).

## Testing

| Suite                                   | Tests | Coverage (statements / branches / functions / lines) |
| --------------------------------------- | ----: | ---------------------------------------------------- |
| API + ingestion (real PostgreSQL)       |    81 | 95.41% / 85.48% / 97.34% / 96.9%                     |
| Web (components, pages, URL state)      |    64 | 99.2% / 91.42% / 98.67% / 99.45%                     |
| End-to-end (Playwright, production CSP) |     8 | –                                                    |

The API tests run against PostgreSQL with a 20-line fixture workbook whose every expected
number is computed by hand ([fixture-expectations.ts](apps/api/tests/support/fixture-expectations.ts)).
The end-to-end suite builds both apps, loads the fixture and fails on any console error or
CSP violation. CI also builds the Docker images and smoke-tests the compose stack through
nginx.

```bash
npm test                 # API (needs TEST_DATABASE_URL) and web
npm run test:coverage    # with coverage thresholds
npm run test:e2e         # needs E2E_DATABASE_URL
npm run lint && npm run typecheck && npm run format:check
```

## Project structure

```
apps/
  api/                 Express API, ingestion pipeline and CLIs
    src/ingest/        XLSX reader, quality rules and star schema (transform.ts), publish
    src/analytics/     metric registry, filters, queries
    src/http/          routes, ETag/LRU cache, CSV, OpenAPI
    tests/             integration (PostgreSQL) and unit tests
  web/                 React dashboards
    src/charts/        line, bars, segmented bar, heatmap, stat tiles
    src/pages/         Overview, Customers, Products, Data quality, Report
e2e/                   Playwright end-to-end tests
docs/                  architecture, API, data quality, security, screenshots
```

## Documentation

- [Architecture and design decisions](docs/architecture.md)
- [API reference](docs/api.md)
- [Data quality](docs/data-quality.md)
- [Security](docs/security.md)
- [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Data and licence

Data: Chen, D. (2012). _Online Retail II_ [Dataset]. UCI Machine Learning Repository.
<https://doi.org/10.24432/C5CG6D>. Licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The dataset is not redistributed in
this repository; the dashboards credit it on every page.

Code: [MIT](LICENSE).
