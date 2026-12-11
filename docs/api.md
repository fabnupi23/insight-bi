# API reference

Base path: `/api/v1`. All endpoints are `GET` and read-only. The machine-readable contract is
served at `/api/openapi.json` (OpenAPI 3.1) with Swagger UI at `/api/docs`.

## Conventions

- **Strict parameters**: an unknown or misspelled parameter is a `400`, never a silently
  unfiltered answer.
- **Lists** repeat the key: `?country=France&country=Germany`.
- **Dates** are calendar days `YYYY-MM-DD`; impossible dates (`2011-02-30`) are rejected.
- **Money** is in pounds sterling, as JSON numbers.
- **CSV**: endpoints with charts accept `format=csv` (UTF-8 with BOM, CRLF, text cells that
  start with `= + - @` are prefixed with `'` so spreadsheets do not run them as formulas).

### Shared filters

| Parameter       | Values                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------- |
| `from`, `to`    | Inclusive dates. Missing bounds mean the first / last day of data; ranges are clamped to the data. |
| `country`       | Up to 50 country names                                                                             |
| `segment`       | RFM segments (`Champions`, `Loyal customers`, …, `No purchases`, `Guest`); see `/meta`             |
| `customer_type` | `new`, `returning`, `guest`                                                                        |

### Caching headers

Every response carries `ETag` (weak), `Cache-Control: no-cache` and `X-Data-Version`. Send the
ETag back in `If-None-Match` to get `304 Not Modified` while the dataset has not changed.

### Errors

```json
{
  "error": {
    "code": "validation_error",
    "message": "Request validation failed",
    "details": [
      { "path": "metric.0", "message": "Invalid option: expected one of \"net_revenue\"|..." }
    ],
    "requestId": "5551111c-27a0-4507-b155-2a5391180b8f"
  }
}
```

| Status | Code               | When                                                      |
| ------ | ------------------ | --------------------------------------------------------- |
| 400    | `validation_error` | Bad or unknown parameter, inverted date range             |
| 404    | `not_found`        | Unknown route                                             |
| 429    | `rate_limited`     | More than `API_RATE_LIMIT` requests per minute per client |
| 503    | `no_data`          | No dataset has been published yet                         |
| 503    | `query_timeout`    | A query ran past `QUERY_TIMEOUT_MS`                       |

## Endpoints

### `GET /meta`

Everything a client needs to build its filters: data range and version, source and licence,
countries (with order counts), segments, customer types, grains, the metric catalog (label,
description, unit, whether higher is better, whether it exists per product) and dimensions.

### `GET /kpis`

| Parameter | Default | Values                                     |
| --------- | ------- | ------------------------------------------ |
| `metric`  | all ten | repeatable metric id                       |
| `compare` | `none`  | `none`, `previous_period`, `previous_year` |

```json
{
  "period": { "from": "2010-12-10", "to": "2011-12-09" },
  "comparison": {
    "type": "previous_period",
    "from": "2009-12-10",
    "to": "2010-12-09",
    "coverage": "full"
  },
  "values": [
    {
      "metric": "net_revenue",
      "value": 9370176.28,
      "previous": 9178653.9,
      "change": 0.02086606403145879
    }
  ]
}
```

`change` is `null` unless `coverage` is `full`.

Metric ids: `net_revenue`, `gross_revenue`, `returns`, `return_rate`, `orders`,
`average_order_value`, `units`, `active_customers`, `new_customers`, `returning_share`.

### `GET /timeseries`

| Parameter | Default       | Values                 |
| --------- | ------------- | ---------------------- |
| `metric`  | `net_revenue` | a metric id            |
| `grain`   | `month`       | `day`, `week`, `month` |

Returns `points: [{ period, value, partial }]`: one point per bucket, including empty ones;
`partial` marks buckets cut short by the range or the data.

### `GET /breakdown`

| Parameter   | Default       | Values                                             |
| ----------- | ------------- | -------------------------------------------------- |
| `dimension` | required      | `country`, `segment`, `customer_type`, `product`   |
| `metric`    | `net_revenue` | a metric id (`product` needs a per-product metric) |
| `limit`     | `10`          | 1–50                                               |

```json
{
  "dimension": "product",
  "metric": "orders",
  "total": 18943,
  "period": { "from": "2010-12-10", "to": "2011-12-09" },
  "rows": [
    {
      "key": "85123A",
      "label": "WHITE HANGING HEART T-LIGHT HOLDER (85123A)",
      "value": 2149,
      "share": null,
      "members": 1
    },
    { "key": null, "label": "Other (3769)", "value": null, "share": null, "members": 3769 }
  ]
}
```

Examples are real responses (top product by orders over the last 12 months of data). The last
row (`key: null`) aggregates the rest. For metrics that are not additive across the dimension
(e.g. orders per product) its value and every `share` are `null`: those counts overlap, and a sum would
be wrong. `total` is always correct, computed at the order grain.

### `GET /cohorts`

Monthly acquisition cohorts in the selected period: size and, per month since acquisition,
active customers, retention and net revenue. `lastMonth.partial` flags a month the data cuts
short. `customer_type` does not apply (cohorts are defined by first purchase) and is listed in
`ignoredFilters` when sent.

### `GET /segments`

RFM segments (customers, shares, net revenue, average recency / frequency / monetary) and the
recency × frequency grid, as of the day after the last order. It is a snapshot: `from`, `to` and
`customer_type` do not apply and are listed in `ignoredFilters` when sent.

### `GET /data-quality`

The published load: source, SHA-256, timings, rows read and loaded; per-rule row counts,
amounts and shares; up to 5 sample rows per rule with their source sheet and row; and the load
history (failure messages are recorded in the database but never returned).

## Other routes

| Route                   | Purpose                                                               |
| ----------------------- | --------------------------------------------------------------------- |
| `GET /health`           | `200` with the database status and published data version (or `null`) |
| `GET /api/openapi.json` | OpenAPI document                                                      |
| `GET /api/docs`         | Swagger UI                                                            |
