# Architecture and design decisions

InsightBI has three parts that share one PostgreSQL database:

1. **Ingestion** (`apps/api/src/ingest`, run as a CLI or a compose job), the only writer.
2. **API** (`apps/api/src/http`, `apps/api/src/analytics`), read-only aggregation endpoints.
3. **Dashboards** (`apps/web`), a static React app that talks only to the API.

```mermaid
flowchart TB
  subgraph Ingestion
    D[download + SHA-256 check] --> X[streaming XLSX reader]
    X -->|COPY| S[(staging.raw_sales)]
    S --> T[TRANSFORM_STEPS<br/>in mart_build]
    T --> V{every row<br/>accounted for?}
    V -- yes --> P[publish: swap schemas,<br/>data_version + 1]
    V -- no --> F[record failure,<br/>drop mart_build]
  end
  P --> M[(mart)]
  M --> A[API: metric layer]
  A --> W[Dashboards]
```

## Ingestion

### Pipeline

`runIngestion()` in [pipeline.ts](../apps/api/src/ingest/pipeline.ts):

1. Takes an **advisory lock** (`pg_try_advisory_lock`), so two loads can never interleave.
2. Inserts a `meta.load_runs` row (`running`) with the source and its SHA-256.
3. **Streams** the workbook: the XLSX is a zip of XML parts, read with `yauzl` + `saxes` row by
   row (shared strings first), and piped into `COPY staging.raw_sales FROM STDIN`. The
   45 MB workbook is never parsed into memory as a whole.
4. Runs the ordered `TRANSFORM_STEPS` ([transform.ts](../apps/api/src/ingest/transform.ts)) in
   a fresh `mart_build` schema: classification, dimensions, facts, constraints, indexes.
5. **Verifies conservation**: rows read must equal the sum of all outcomes (accepted plus
   every rule). A mismatch fails the load.
6. **Publishes in one transaction**: lock `meta.data_state`, rename `mart` → `mart_old`,
   `mart_build` → `mart`, increment `data_version`, mark the run `succeeded`. Then drops
   `mart_old` and truncates staging.

On any error the run is marked `failed` (the message is stored but never exposed by the API),
`mart_build` is dropped, and the published `mart` is untouched. Dashboards therefore see either
the previous complete dataset or the new complete one, never a mix.

### Why ELT in SQL

The rules and the star schema are a sequence of `CREATE TABLE … AS SELECT` statements. Over a
million rows, set-based SQL inside PostgreSQL is faster than moving rows through Node, and each
step can be read, explained (`EXPLAIN ANALYZE`) and tested on its own. The steps run with
`statement_timeout = 0` and `work_mem = 128MB` for the session only.

### Measured cost

On the real dataset: 77–79 s end to end on a laptop. Profiling showed about 17 s of the 38 s
classification step is the per-row timestamp check (regex plus `pg_input_is_valid`), which is
kept: strict date parsing matters more than a few seconds in a batch job.

## Data model

```mermaid
erDiagram
  fact_orders ||--o{ fact_sales : "invoice_no"
  dim_customer ||--o{ fact_orders : "customer_id (null = guest)"
  dim_date ||--o{ fact_orders : "date_key"
  dim_product ||--o{ fact_sales : "stock_code"
  dim_date ||--o{ fact_sales : "date_key"
  dim_customer ||--o{ customer_months : "customer_id"
```

| Table                  | Grain                                        | Notes                                                                        |
| ---------------------- | -------------------------------------------- | ---------------------------------------------------------------------------- |
| `mart.fact_orders`     | one row per invoice                          | `order_type` sale/return, amount, units, country, `customer_type`, `segment` |
| `mart.fact_sales`      | one row per invoice × product                | quantity, amount, `source_lines`; carries the order's filter attributes      |
| `mart.dim_customer`    | one row per customer                         | home country, first/last order, cohort month, R/F/M scores, segment          |
| `mart.dim_product`     | one row per stock code                       | the most frequent description (1,210 codes have several)                     |
| `mart.dim_date`        | one row per day                              | week and month starts, ISO weekday                                           |
| `mart.customer_months` | one row per customer × month with a purchase | the basis of the cohort matrix                                               |
| `mart.excluded_lines`  | one row per rejected line                    | rule, source sheet and row: every exclusion is traceable                     |

### Grain decision: order × product, not source line

The source has 11,003 order/product pairs spread over several lines (the same item at two prices,
or a quantity split in two). Keeping source lines made "orders containing product X" a
`count(DISTINCT invoice_no)`, which forced a sort over a million rows (2.85 s for the product
ranking by orders). Consolidating to one row per order × product makes it a plain `count(*)`:
**0.52 s**. `source_lines` keeps the link back to the source.

### Denormalised filter attributes

`country`, `customer_type` and `segment` are copied from the order onto `fact_sales`. Every
dashboard filter is therefore a predicate on the fact table itself (no join), and the totals of
both facts agree for any filter. An integration test asserts this invariant.

### Segments (RFM)

Computed per identified customer as of the day after the last order:

- **Recency**: days since the last sale order; **frequency**: sale orders; **monetary**: net amount.
- Scores 1–5 from `percent_rank()`, not `ntile()`: tied values always get the same score, so the
  segmentation is deterministic.
- Ten named segments from (R, F), e.g. Champions = R5 and F ≥ 4; plus **No purchases** (only
  returns in the data) and **Guest** (no customer id).

**New vs returning**: a customer's first sale order is `new`; every later order is `returning`;
orders without a customer id are `guest`. The data starts in December 2009, so customers
acquired before that look new in the first months (left-censoring). The dashboards say so.

## Metric layer

[metrics.ts](../apps/api/src/analytics/metrics.ts) defines each metric once, as SQL over the
order grain and, where meaningful, the line grain:

| Metric                              | Additive over products? | Notes                                                       |
| ----------------------------------- | ----------------------- | ----------------------------------------------------------- |
| Net / gross revenue, returns, units | yes                     | summed in `numeric`, cast to `float8` only for the response |
| Orders                              | no                      | an order with three products would count three times        |
| Return rate, AOV, returning share   | no                      | ratios: computed from their parts, never averaged           |
| Active / new customers              | no (order grain only)   | not available per product                                   |

This drives the breakdown endpoint:

- **Additive metrics**: one query ranks the top N and computes the total and "Other" with window
  sums.
- **Non-additive metrics**: the total comes from the order grain (correct by construction), and
  "Other" is returned as `null` with its member count when it cannot be summed. The UI explains
  it ("an order often contains several products, so their order counts overlap") instead of
  printing a wrong number. A first version summed "orders" across products and reported a
  total of 992,036, against 46,921 orders in the whole dataset; this is the bug the design
  prevents.

## Filters and periods

- `from` / `to` are **clamped to the data**: a missing bound means the first or last day of
  data, a range beyond it is cut. Every response reports the period it actually covers.
- Time buckets come from `generate_series` and are left-joined to the facts, so a day without
  orders is a real zero, and buckets cut short by the range or the data are flagged `partial`.
- Comparisons (`previous_period`, `previous_year`) report `coverage` (`full`, `partial`, `none`).
  A change is computed only with full coverage: comparing a full year with half a year of data
  would show a fake doubling.

## Caching

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant DB as PostgreSQL
  B->>A: GET /kpis?... (If-None-Match: W/"abc")
  A->>DB: SELECT data_version (cheap)
  alt ETag matches
    A-->>B: 304 Not Modified
  else LRU hit
    A-->>B: 200 (cached result)
  else miss
    A->>DB: aggregation query
    A-->>B: 200 + ETag
  end
```

The ETag is a hash of (endpoint, normalised parameters, data version). Parameters are sorted
and deduplicated before hashing, so `country=B&country=A` and `country=A&country=B` share a
cache entry. Publishing a dataset changes the version and invalidates every entry at once:
nothing can be served stale, and no TTL needs tuning. The in-process LRU (500 entries) makes a
repeated view cost ~4 ms.

## Frontend

- **State in the URL**: filters use the API's parameter names, so a dashboard view can be
  bookmarked, shared or reloaded exactly. Page parameters (metric, grain, comparison) are
  validated against allowed values.
- **TanStack Query** with `keepPreviousData`: the previous chart stays on screen (marked busy)
  while a new slice loads; no skeleton flash.
- **Charts** are small hand-written SVG components on `d3-scale` / `d3-shape`: a line with
  crosshair, ranked bars, a segmented bar, heatmaps and stat tiles. Each has a keyboard reading
  mode and a table view, and none needs inline styles (geometry is set through the CSSOM), so
  the CSP has no `unsafe-inline`.
- **Colour**: a validated categorical palette (checked for colour-vision deficiencies in light
  and dark mode), a single-hue sequential scale for heatmaps, and colour that follows the entity
  (a customer type keeps its colour under any filter). Identity is never colour alone: legends,
  labels and table views carry it too.

## Testing strategy

| Layer      | How                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------- |
| Ingestion  | A 20-line fixture workbook with one case per rule; every expected number computed by hand |
| SQL / API  | Supertest against real PostgreSQL (no mocks of the database), coverage-gated              |
| Web        | Testing Library over the whole app with an in-memory fake API; URL state asserted         |
| End-to-end | Playwright on the production builds under the production CSP                              |
| Delivery   | CI builds the Docker images and smoke-tests the compose stack through nginx               |
