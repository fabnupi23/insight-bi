/**
 * The transformation from `staging.raw_sales` to the star schema the dashboards read.
 *
 * Everything is built in a fresh `mart_build` schema; `publish()` in pipeline.ts then swaps
 * it in for `mart` inside one transaction. Dashboards therefore see either the previous
 * complete dataset or the new complete one, never a half-built mix.
 *
 * ## Quality rules
 *
 * Every staged row gets exactly one outcome: the first rule it breaks, or `sale` / `return`
 * when it passes them all. Rules were chosen from the real data, not assumed:
 *
 * | Rule               | What it catches (Online Retail II)                                         |
 * | ------------------ | -------------------------------------------------------------------------- |
 * | `sheet_overlap`    | Invoices present in an earlier sheet: 1-9 Dec 2010 is in both yearly sheets, line for line |
 * | `unparseable`      | Missing or malformed invoice, stock code, quantity, price, date or country |
 * | `duplicate_line`   | Exact repeats of a line within a sheet (all eight columns equal)            |
 * | `non_merchandise`  | Postage, carriage, fees, bank charges, manual adjustments, samples, vouchers, test codes |
 * | `invalid_price`    | Unit price <= 0 (free items, write-offs, bad-debt adjustments)              |
 * | `stock_adjustment` | Non-cancellation lines with quantity <= 0 (damaged, lost, recounted stock)  |
 * | `invalid_return`   | Cancellation lines with a positive quantity                                 |
 *
 * Accepted lines are `sale` (quantity > 0) or `return` (cancellation invoice "C...",
 * quantity < 0). Lines without a customer id are kept as guest purchases: they count in
 * revenue, orders and products, but not in customer metrics.
 */

/** Stock codes that are not merchandise, as found in the dataset. */
export const NON_MERCHANDISE_PATTERN =
  "^(POST|DOT|C2|M|D|S|B|CRUK|PADS|AMAZONFEE|BANK CHARGES|ADJUST[0-9]*|TEST[0-9]+|GIFT(_.*)?)$";

export const REJECTION_RULES = [
  "sheet_overlap",
  "unparseable",
  "duplicate_line",
  "non_merchandise",
  "invalid_price",
  "stock_adjustment",
  "invalid_return",
] as const;
export type RejectionRule = (typeof REJECTION_RULES)[number];

/** RFM segment names by (recency score, frequency score); see the `customer_rfm` step. */
export const RFM_SEGMENTS = [
  "Champions",
  "Loyal customers",
  "Potential loyalists",
  "New customers",
  "Promising",
  "Need attention",
  "About to sleep",
  "At risk",
  "Can't lose them",
  "Hibernating",
] as const;

export interface TransformStep {
  name: string;
  sql: string;
}

export const TRANSFORM_STEPS: readonly TransformStep[] = [
  {
    name: "reset build schema",
    sql: `DROP SCHEMA IF EXISTS mart_build CASCADE; CREATE SCHEMA mart_build;`,
  },
  {
    name: "classify staged rows",
    sql: `
CREATE TABLE mart_build.classified AS
WITH sheets AS (
  -- Sheets in chronological order of their first invoice (workbook order is not stored).
  SELECT source_sheet, dense_rank() OVER (ORDER BY min(invoice_ts), source_sheet) AS sheet_order
  FROM staging.raw_sales GROUP BY source_sheet
),
typed AS (
  SELECT
    r.source_sheet,
    r.source_row,
    nullif(btrim(r.invoice), '')                                   AS invoice_no,
    upper(nullif(btrim(r.stock_code), ''))                         AS stock_code,
    nullif(regexp_replace(btrim(r.description), '\\s+', ' ', 'g'), '') AS description,
    CASE WHEN btrim(r.quantity) ~ '^-?[0-9]{1,9}$' THEN btrim(r.quantity)::integer END AS quantity,
    CASE WHEN btrim(r.price) ~ '^-?[0-9]{1,9}(\\.[0-9]+)?$' THEN round(btrim(r.price)::numeric, 3) END AS unit_price,
    -- pg_input_is_valid (PostgreSQL 16+) rejects impossible dates such as 2011-02-30 without
    -- raising; the regex first rules out special inputs like 'now' or 'infinity'.
    CASE WHEN btrim(r.invoice_ts) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}(:[0-9]{2})?$'
          AND pg_input_is_valid(btrim(r.invoice_ts), 'timestamp')
         THEN btrim(r.invoice_ts)::timestamp END                   AS invoice_ts,
    CASE WHEN btrim(r.customer_id) ~ '^[0-9]+(\\.0+)?$'
         THEN regexp_replace(btrim(r.customer_id), '\\.0+$', '') END AS customer_id,
    nullif(btrim(r.customer_id), '') IS NOT NULL
      AND btrim(r.customer_id) !~ '^[0-9]+(\\.0+)?$'                AS bad_customer,
    nullif(btrim(r.country), '')                                   AS country,
    sheets.sheet_order
  FROM staging.raw_sales r
  JOIN sheets USING (source_sheet)
),
flagged AS (
  SELECT t.*,
    -- An invoice belongs to the first sheet it appears in; copies in later sheets overlap.
    t.sheet_order > min(t.sheet_order) OVER (PARTITION BY t.invoice_no) AS in_earlier_sheet,
    row_number() OVER (
      PARTITION BY t.source_sheet, t.invoice_no, t.stock_code, t.description, t.quantity,
                   t.invoice_ts, t.unit_price, t.customer_id, t.country
      ORDER BY t.source_row
    ) AS copy_number
  FROM typed t
)
SELECT
  source_sheet, source_row, invoice_no, stock_code, description, quantity, unit_price,
  invoice_ts, customer_id, country,
  CASE
    WHEN in_earlier_sheet THEN 'sheet_overlap'
    WHEN invoice_no IS NULL OR invoice_no !~ '^[A-Z]?[0-9]+$' OR stock_code IS NULL
      OR quantity IS NULL OR unit_price IS NULL OR invoice_ts IS NULL OR country IS NULL
      OR bad_customer THEN 'unparseable'
    WHEN copy_number > 1 THEN 'duplicate_line'
    WHEN stock_code ~ '${NON_MERCHANDISE_PATTERN}' THEN 'non_merchandise'
    WHEN unit_price <= 0 THEN 'invalid_price'
    WHEN invoice_no NOT LIKE 'C%' AND quantity <= 0 THEN 'stock_adjustment'
    WHEN invoice_no LIKE 'C%' AND quantity >= 0 THEN 'invalid_return'
    WHEN invoice_no LIKE 'C%' THEN 'return'
    ELSE 'sale'
  END AS outcome
FROM flagged;`,
  },
  {
    name: "excluded lines",
    sql: `
CREATE TABLE mart_build.excluded_lines AS
SELECT outcome AS rule, source_sheet, source_row, invoice_no, stock_code, description,
       quantity, unit_price, invoice_ts, customer_id, country
FROM mart_build.classified
WHERE outcome NOT IN ('sale', 'return');
CREATE INDEX ON mart_build.excluded_lines (rule);`,
  },
  {
    name: "product dimension",
    sql: `
CREATE TABLE mart_build.dim_product AS
WITH accepted AS (
  SELECT stock_code, description FROM mart_build.classified WHERE outcome IN ('sale', 'return')
),
named AS (
  -- The most frequent description wins (ties: alphabetical); 1,210 codes have several.
  SELECT DISTINCT ON (stock_code) stock_code, description
  FROM (
    SELECT stock_code, description, count(*) AS uses
    FROM accepted WHERE description IS NOT NULL GROUP BY 1, 2
  ) AS d
  ORDER BY stock_code, uses DESC, description
)
SELECT a.stock_code, coalesce(n.description, 'Unnamed product') AS description
FROM (SELECT DISTINCT stock_code FROM accepted) AS a
LEFT JOIN named n USING (stock_code);
ALTER TABLE mart_build.dim_product ADD PRIMARY KEY (stock_code);`,
  },
  {
    name: "order facts (base)",
    sql: `
CREATE TABLE mart_build.orders_base AS
SELECT
  invoice_no,
  min(outcome)                         AS order_type,
  min(invoice_ts)                      AS order_ts,
  min(invoice_ts)::date                AS date_key,
  min(customer_id)                     AS customer_id,
  -- An invoice ships to one country; mode() guards against stray inconsistencies.
  mode() WITHIN GROUP (ORDER BY country) AS country,
  count(*)::integer                    AS lines,
  sum(abs(quantity))::integer          AS units,
  round(sum(quantity * unit_price), 3) AS amount
FROM mart_build.classified
WHERE outcome IN ('sale', 'return')
GROUP BY invoice_no;`,
  },
  {
    name: "customer dimension and RFM",
    sql: `
CREATE TABLE mart_build.dim_customer AS
WITH identified AS (
  SELECT * FROM mart_build.orders_base WHERE customer_id IS NOT NULL
),
net AS (
  SELECT customer_id, sum(amount) AS net_amount FROM identified GROUP BY 1
),
home AS (
  -- A customer's country: where most of their orders ship (ties: the latest order).
  SELECT DISTINCT ON (customer_id) customer_id, country
  FROM (
    SELECT customer_id, country, count(*) AS orders, max(order_ts) AS latest
    FROM identified GROUP BY 1, 2
  ) AS c
  ORDER BY customer_id, orders DESC, latest DESC
),
snapshot AS (SELECT max(date_key) + 1 AS day FROM mart_build.orders_base),
activity AS (
  SELECT customer_id,
         min(date_key) AS first_order_date,
         max(date_key) AS last_order_date,
         count(*)::integer AS frequency,
         (SELECT day FROM snapshot) - max(date_key) AS recency_days
  FROM identified WHERE order_type = 'sale' GROUP BY 1
),
scored AS (
  -- Scores 1-5 from percentile ranks: tied values always get the same score, so the
  -- segmentation is deterministic (ntile() would split ties arbitrarily).
  SELECT a.*,
    least(5, 1 + floor(5 * percent_rank() OVER (ORDER BY a.recency_days DESC)))::integer AS r_score,
    least(5, 1 + floor(5 * percent_rank() OVER (ORDER BY a.frequency)))::integer         AS f_score,
    least(5, 1 + floor(5 * percent_rank() OVER (ORDER BY n.net_amount)))::integer        AS m_score
  FROM activity a JOIN net n USING (customer_id)
)
SELECT
  h.customer_id,
  h.country,
  s.first_order_date,
  date_trunc('month', s.first_order_date)::date AS cohort_month,
  s.last_order_date,
  coalesce(s.frequency, 0)                      AS frequency,
  s.recency_days,
  round(n.net_amount, 3)                        AS net_amount,
  s.r_score, s.f_score, s.m_score,
  CASE
    WHEN s.customer_id IS NULL THEN 'No purchases'
    WHEN s.r_score = 5 AND s.f_score >= 4 THEN 'Champions'
    WHEN s.r_score >= 3 AND s.f_score >= 4 THEN 'Loyal customers'
    WHEN s.r_score >= 4 AND s.f_score BETWEEN 2 AND 3 THEN 'Potential loyalists'
    WHEN s.r_score = 5 AND s.f_score = 1 THEN 'New customers'
    WHEN s.r_score = 4 AND s.f_score = 1 THEN 'Promising'
    WHEN s.r_score = 3 AND s.f_score = 3 THEN 'Need attention'
    WHEN s.r_score = 3 THEN 'About to sleep'
    WHEN s.f_score = 5 THEN 'Can''t lose them'
    WHEN s.f_score >= 3 THEN 'At risk'
    ELSE 'Hibernating'
  END AS segment
FROM home h
JOIN net n USING (customer_id)
LEFT JOIN scored s USING (customer_id);
ALTER TABLE mart_build.dim_customer ADD PRIMARY KEY (customer_id);`,
  },
  {
    name: "order and line facts",
    sql: `
-- Customer type and segment are copied onto the facts so that dashboard filters never need
-- a join (a deliberate denormalisation; the dimensions remain the source of truth).
-- New vs returning: a customer's first sale order is "new"; every later order (and any
-- return) of an identified customer is "returning"; orders without a customer are "guest".
CREATE TABLE mart_build.fact_orders AS
SELECT
  o.*,
  CASE
    WHEN o.customer_id IS NULL THEN 'guest'
    WHEN o.order_type = 'sale' AND o.invoice_no = first_value(o.invoice_no) OVER (
      PARTITION BY o.customer_id, o.order_type ORDER BY o.order_ts, o.invoice_no
    ) THEN 'new'
    ELSE 'returning'
  END AS customer_type,
  coalesce(c.segment, 'Guest') AS segment
FROM mart_build.orders_base o
LEFT JOIN mart_build.dim_customer c USING (customer_id);
ALTER TABLE mart_build.fact_orders ADD PRIMARY KEY (invoice_no);
DROP TABLE mart_build.orders_base;

-- Grain: one row per order and product. 11,003 order/product pairs of the source span
-- several lines (the same item at two prices, or split quantities); consolidating them makes
-- "orders containing a product" a plain count(*) instead of a count(DISTINCT), which is
-- several times faster over a million rows. source_lines keeps the link to the source.
CREATE TABLE mart_build.fact_sales AS
SELECT
  o.invoice_no,
  o.order_type                                    AS line_type,
  o.date_key,
  c.stock_code,
  sum(c.quantity)::integer                        AS quantity,
  round(sum(c.quantity * c.unit_price), 3)        AS amount,
  count(*)::integer                               AS source_lines,
  o.customer_id,
  o.country,
  o.customer_type,
  o.segment
FROM mart_build.classified c
JOIN mart_build.fact_orders o USING (invoice_no)
WHERE c.outcome IN ('sale', 'return')
GROUP BY o.invoice_no, c.stock_code;  -- o.* is functionally dependent on its primary key
ALTER TABLE mart_build.fact_sales ADD PRIMARY KEY (invoice_no, stock_code);`,
  },
  {
    name: "date dimension and customer months",
    sql: `
CREATE TABLE mart_build.dim_date AS
SELECT
  d::date                                   AS date_key,
  date_trunc('week', d)::date                AS week_start,
  date_trunc('month', d)::date               AS month_start,
  extract(isodow FROM d)::integer            AS iso_weekday
FROM generate_series(
  (SELECT min(date_key) FROM mart_build.fact_orders),
  (SELECT max(date_key) FROM mart_build.fact_orders),
  interval '1 day'
) AS d;
ALTER TABLE mart_build.dim_date ADD PRIMARY KEY (date_key);

-- One row per customer and month with a purchase: the basis of the cohort matrix.
CREATE TABLE mart_build.customer_months AS
SELECT customer_id, date_trunc('month', date_key)::date AS month,
       count(*)::integer AS orders, round(sum(amount), 3) AS amount
FROM mart_build.fact_orders
WHERE customer_id IS NOT NULL AND order_type = 'sale'
GROUP BY 1, 2;
ALTER TABLE mart_build.customer_months ADD PRIMARY KEY (customer_id, month);`,
  },
  {
    name: "constraints and indexes",
    sql: `
ALTER TABLE mart_build.fact_orders
  ADD CHECK (order_type IN ('sale', 'return')),
  ADD CHECK (customer_type IN ('new', 'returning', 'guest')),
  ADD CHECK ((order_type = 'sale') = (amount > 0)),
  ALTER COLUMN date_key SET NOT NULL,
  ALTER COLUMN country SET NOT NULL,
  ALTER COLUMN segment SET NOT NULL;
ALTER TABLE mart_build.fact_sales
  ADD CHECK (line_type IN ('sale', 'return')),
  ADD CHECK ((line_type = 'sale') = (quantity > 0)),
  ADD CHECK ((line_type = 'sale') = (amount > 0)),
  ADD FOREIGN KEY (invoice_no) REFERENCES mart_build.fact_orders (invoice_no),
  ADD FOREIGN KEY (stock_code) REFERENCES mart_build.dim_product (stock_code),
  ADD FOREIGN KEY (date_key) REFERENCES mart_build.dim_date (date_key);
ALTER TABLE mart_build.fact_orders
  ADD FOREIGN KEY (customer_id) REFERENCES mart_build.dim_customer (customer_id),
  ADD FOREIGN KEY (date_key) REFERENCES mart_build.dim_date (date_key);
CREATE INDEX ON mart_build.fact_orders (date_key);
CREATE INDEX ON mart_build.fact_orders (country, date_key);
CREATE INDEX ON mart_build.fact_orders (customer_id);
CREATE INDEX ON mart_build.fact_sales (date_key);
DROP TABLE mart_build.classified;
ANALYZE mart_build.fact_orders;
ANALYZE mart_build.fact_sales;
ANALYZE mart_build.dim_customer;`,
  },
];

/** Per-rule counts and amounts, read from the build schema before it is published. */
export const QUALITY_SUMMARY_SQL = `
SELECT rule, count(*)::integer AS rows,
       coalesce(round(sum(quantity * unit_price), 2), 0)::float8 AS amount
FROM mart_build.excluded_lines GROUP BY rule`;

export const ACCEPTED_SUMMARY_SQL = `
SELECT line_type AS rule, sum(source_lines)::integer AS rows, round(sum(amount), 2)::float8 AS amount
FROM mart_build.fact_sales GROUP BY line_type`;
