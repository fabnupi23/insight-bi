# Data quality

Every source row gets **exactly one outcome**: the first rule it breaks, in the order below, or
`sale` / `return` when it passes them all. The pipeline refuses to publish unless the outcomes
add up to the rows read, and every excluded row is kept in `mart.excluded_lines` with its source
sheet and row number, so any number on a dashboard can be traced back to the workbook.

The rules were chosen by profiling the real data, not assumed up front.

## Rules

| #   | Outcome            | Catches                                                                                                 |
| --- | ------------------ | ------------------------------------------------------------------------------------------------------- |
| 1   | `sheet_overlap`    | Invoices already present in an earlier sheet: 1–9 Dec 2010 appears in both yearly sheets, line for line |
| 2   | `unparseable`      | Missing or malformed invoice, stock code, quantity, price, date or country                              |
| 3   | `duplicate_line`   | Exact repeats of a line within a sheet (all eight columns equal)                                        |
| 4   | `non_merchandise`  | Postage, carriage, fees, bank charges, manual adjustments, samples, vouchers, test codes                |
| 5   | `invalid_price`    | Unit price zero or negative (free items, write-offs, bad-debt adjustments)                              |
| 6   | `stock_adjustment` | Non-cancellation lines with quantity ≤ 0 (damaged, lost or recounted stock)                             |
| 7   | `invalid_return`   | Cancellation invoices (`C…`) with a positive quantity                                                   |
| –   | `sale`             | Accepted: quantity > 0                                                                                  |
| –   | `return`           | Accepted: a cancellation invoice with quantity < 0                                                      |

Lines without a customer id are **kept** as guest purchases: they count in revenue, orders and
products, but not in customer metrics (active customers, cohorts, RFM).

## Results on the real dataset

Online Retail II, SHA-256
`bcbe73b35f5b7babf197fb0cb983a11f5d9ff929078d4aa53d171b1f2df2e980`, loaded in 77 s:

| Outcome            |      Rows | Share of rows read |    Amount (£) |
| ------------------ | --------: | -----------------: | ------------: |
| `sheet_overlap`    |    22,523 |              2.11% |    377,488.45 |
| `unparseable`      |         0 |                 0% |             0 |
| `duplicate_line`   |    11,812 |              1.11% |     54,228.42 |
| `non_merchandise`  |     5,819 |              0.55% |    −71,901.95 |
| `invalid_price`    |     5,963 |              0.56% |             0 |
| `stock_adjustment` |         0 |                 0% |             0 |
| `invalid_return`   |         0 |                 0% |             0 |
| **`sale`**         | 1,003,340 |             94.00% | 19,643,861.62 |
| **`return`**       |    17,914 |              1.68% |   −716,425.97 |
| **Total**          | 1,067,371 |               100% |               |

1,021,254 rows (95.7%) are loaded; 46,117 are excluded.

## Findings

- **The two sheets overlap.** The workbook has one sheet per year, and 1–9 December 2010 is in
  both. Without `sheet_overlap`, those nine days would count twice (£377k of revenue).
- **Exact duplicates are real.** 11,812 lines repeat another line in every column. They are
  treated as export artefacts, not as two purchases of the same item in the same minute.
- **Non-merchandise is a closed list of codes** (`POST`, `DOT`, `M`, `BANK CHARGES`, `AMAZONFEE`,
  `ADJUST…`, `TEST…`, `GIFT…`, …). They would otherwise rank among the "top products" (postage
  is on many orders) and distort units and average order value.
- **Two rules caught nothing here, and stay.** All 3,456 lines with a negative quantity outside a
  cancellation also have a price ≤ 0, so `invalid_price` (rule 5) catches them before
  `stock_adjustment` (rule 6); the single positive-quantity cancellation is a non-merchandise
  code. Both rules still run: they guard against inputs this dataset happens not to contain, and
  the fixture workbook tests them.
- **Products have several names.** 1,210 stock codes appear with more than one description;
  the most frequent description wins (ties: alphabetical).
- **Same product, same order, several lines.** 11,003 order/product pairs span more than one
  line (two prices, or a split quantity). They are consolidated into one `fact_sales` row, and
  `source_lines` records how many lines it came from.
- **History is left-censored.** The data starts in December 2009, so customers acquired earlier
  look "new" in the first months. The dashboards and the metric description say so.

## Where to see it

- The **Data quality** dashboard: rows read and loaded, the rule chart, sample rows per rule
  (as read from the workbook), and the load history.
- `GET /api/v1/data-quality` returns the same data.
- `mart.excluded_lines` holds every excluded row for ad-hoc SQL.
