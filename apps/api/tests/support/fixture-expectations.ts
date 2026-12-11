/**
 * Every number the fixture workbook (src/ingest/fixture.ts) must produce, computed by hand
 * from its 20 lines, never copied from program output.
 *
 * Accepted sale lines (qty x price = amount):
 *   489001  85123A  6 x 2.55  = 15.30   12345 UK      2010-12-01
 *   489001  22423   2 x 12.75 = 25.50   12345 UK      2010-12-01
 *   489002  84879  12 x 1.69  = 20.28   12346 France  2010-12-03
 *   489003  85123A  4 x 2.55  = 10.20   guest UK      2010-12-05
 *   489006  84879  24 x 1.69  = 40.56   12345 UK      2010-12-08
 *   491000  85123A 10 x 2.55  = 25.50   12347 Germany 2011-01-15
 *   491001  22423   1 x 12.75 = 12.75   12345 UK      2011-02-02
 *   491001  84879   6 x 1.69  = 10.14   12345 UK      2011-02-02  } one order/product row:
 *   491001  84879   2 x 1.45  =  2.90   12345 UK      2011-02-02  } 8 units, 13.04
 *   491002  85123A  3 x 2.55  =  7.65   guest UK      2011-02-20
 *   491005  84879  12 x 1.69  = 20.28   12346 France  2011-03-05
 *   gross = 191.06, units = 82, sale orders = 8
 * Accepted return line:
 *   C489007 84879  -2 x 1.69  = -3.38   12346 France  2011-01-10
 * Net revenue = 191.06 - 3.38 = 187.68.
 */
export const FIXTURE = {
  rowsRead: 20,
  rowsLoaded: 12,
  dateRange: { minDate: "2010-12-01", maxDate: "2011-03-05" },
  rules: [
    { rule: "sheet_overlap", rows: 1, amount: 40.56 },
    { rule: "unparseable", rows: 1, amount: 0 },
    { rule: "duplicate_line", rows: 1, amount: 25.5 },
    { rule: "non_merchandise", rows: 2, amount: -82 }, // postage 18.00 + bad debt -100.00
    { rule: "invalid_price", rows: 1, amount: 0 },
    { rule: "stock_adjustment", rows: 1, amount: -63.75 }, // -5 x 12.75
    { rule: "invalid_return", rows: 1, amount: 38.25 }, // 3 x 12.75
    { rule: "sale", rows: 11, amount: 191.06 },
    { rule: "return", rows: 1, amount: -3.38 },
  ],
  kpis: {
    net_revenue: 187.68,
    gross_revenue: 191.06,
    returns: 3.38,
    return_rate: 3.38 / 191.06,
    orders: 8,
    average_order_value: 191.06 / 8,
    units: 82,
    active_customers: 3,
    new_customers: 3, // 489001, 489002, 491000
    returning_share: 3 / 6, // returning 489006, 491001, 491005 of 6 identified sale orders
  },
  /** Net revenue by month. */
  months: [
    { period: "2010-12-01", value: 111.84, partial: false }, // 40.80 + 20.28 + 10.20 + 40.56
    { period: "2011-01-01", value: 22.12, partial: false }, // -3.38 + 25.50
    { period: "2011-02-01", value: 33.44, partial: false }, // 25.79 + 7.65
    { period: "2011-03-01", value: 20.28, partial: true }, // data ends on 5 March
  ],
  countries: { "United Kingdom": 125, France: 37.18, Germany: 25.5 },
  products: {
    "84879": { net: 90.78, units: 56, orders: 4 }, // 20.28 + 40.56 + 13.04 + 20.28 - 3.38
    "85123A": { net: 58.65, units: 23, orders: 4 },
    "22423": { net: 38.25, units: 3, orders: 2 },
  },
  /**
   * RFM, as of 2011-03-06 (day after the last order). Recency: 12345 last bought 2011-02-02
   * (32 days), 12346 on 2011-03-05 (1), 12347 on 2011-01-15 (50). Frequencies 3, 2, 1.
   * percent_rank over three customers gives 0, 0.5, 1, so scores 1, 3, 5.
   */
  customers: [
    {
      customer_id: "12345",
      country: "United Kingdom",
      frequency: 3,
      recency_days: 32,
      net_amount: "107.150",
      r_score: 3,
      f_score: 5,
      m_score: 5,
      segment: "Loyal customers",
    },
    {
      customer_id: "12346",
      country: "France",
      frequency: 2,
      recency_days: 1,
      net_amount: "37.180",
      r_score: 5,
      f_score: 3,
      m_score: 3,
      segment: "Potential loyalists",
    },
    {
      customer_id: "12347",
      country: "Germany",
      frequency: 1,
      recency_days: 50,
      net_amount: "25.500",
      r_score: 1,
      f_score: 1,
      m_score: 1,
      segment: "Hibernating",
    },
  ],
  /** Cohort 2010-12: 12345 and 12346; 12345 returns in February, 12346 in March. */
  cohorts: [
    {
      cohort: "2010-12-01",
      size: 2,
      cells: [
        { offset: 0, customers: 2, retention: 1, revenue: 101.64 }, // 81.36 + 20.28
        { offset: 2, customers: 1, retention: 0.5, revenue: 25.79 },
        { offset: 3, customers: 1, retention: 0.5, revenue: 20.28 },
      ],
    },
    {
      cohort: "2011-01-01",
      size: 1,
      cells: [{ offset: 0, customers: 1, retention: 1, revenue: 25.5 }],
    },
  ],
} as const;
