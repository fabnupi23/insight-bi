/**
 * The metric registry: the single definition of every number the dashboards show.
 *
 * Each metric is an aggregate expression over the order fact (alias `o`) and, where it means
 * something per product, over the line fact (alias `s`). Expressions are trusted constants
 * chosen by id from this registry; a request can only name an id, never send SQL.
 *
 * Conventions: `amount` is signed (returns are negative), so net revenue is a plain sum.
 * Ratios are computed from their aggregated parts (never averaged per group), which keeps
 * them correct for any slice, including the "Other" bucket of a breakdown.
 */
export type MetricUnit = "currency" | "count" | "ratio";

export interface MetricDefinition {
  label: string;
  description: string;
  unit: MetricUnit;
  /** Whether a rise is good news (drives the colour of the change, not the value). */
  higherIsBetter: boolean;
  /**
   * Additive metrics are 0 for an empty slice (ratios are undefined: null), and the value
   * of a group of dimension members is the sum of their values.
   */
  additive: boolean;
  /**
   * Whether the line-level expression is additive across products. Not always the same as
   * at order level: an order holds several products, so distinct counts overlap.
   */
  linesAdditive?: boolean;
  /**
   * Whether the line-level expression has a meaning for a *group* of products (the "Other"
   * row of a breakdown). Not for order counts: an order can hold products of both groups.
   */
  linesGroupable?: boolean;
  orders: string;
  lines?: string;
}

const sale = (alias: "o" | "s") =>
  alias === "o" ? "o.order_type = 'sale'" : "s.line_type = 'sale'";
const ret = (alias: "o" | "s") =>
  alias === "o" ? "o.order_type = 'return'" : "s.line_type = 'return'";

const gross = (a: "o" | "s") => `sum(${a}.amount) FILTER (WHERE ${sale(a)})`;
const returns = (a: "o" | "s") => `coalesce(-sum(${a}.amount) FILTER (WHERE ${ret(a)}), 0)`;

export const METRICS = {
  net_revenue: {
    label: "Net revenue",
    description: "Sales minus returns, in pounds sterling.",
    unit: "currency",
    higherIsBetter: true,
    additive: true,
    orders: "sum(o.amount)",
    lines: "sum(s.amount)",
  },
  gross_revenue: {
    label: "Gross revenue",
    description: "Value of sales before returns, in pounds sterling.",
    unit: "currency",
    higherIsBetter: true,
    additive: true,
    orders: gross("o"),
    lines: gross("s"),
  },
  returns: {
    label: "Returns",
    description: "Value of returned goods (cancelled invoices), in pounds sterling.",
    unit: "currency",
    higherIsBetter: false,
    additive: true,
    orders: returns("o"),
    lines: returns("s"),
  },
  return_rate: {
    label: "Return rate",
    description: "Returns as a share of gross revenue.",
    unit: "ratio",
    higherIsBetter: false,
    additive: false,
    orders: `${returns("o")} / nullif(${gross("o")}, 0)`,
    lines: `${returns("s")} / nullif(${gross("s")}, 0)`,
  },
  orders: {
    label: "Orders",
    description: "Number of sale invoices (returns not counted).",
    unit: "count",
    higherIsBetter: true,
    additive: true,
    orders: `count(*) FILTER (WHERE ${sale("o")})`,
    // Orders containing the product (the line fact has one row per order and product);
    // one order counts once for each of its products, hence not additive across products.
    lines: `count(*) FILTER (WHERE ${sale("s")})`,
    linesAdditive: false,
    linesGroupable: false,
  },
  average_order_value: {
    label: "Average order value",
    description: "Gross revenue per sale order.",
    unit: "currency",
    higherIsBetter: true,
    additive: false,
    orders: `${gross("o")} / nullif(count(*) FILTER (WHERE ${sale("o")}), 0)`,
  },
  units: {
    label: "Units sold",
    description: "Items sold on sale orders.",
    unit: "count",
    higherIsBetter: true,
    additive: true,
    orders: `sum(o.units) FILTER (WHERE ${sale("o")})`,
    lines: `sum(s.quantity) FILTER (WHERE ${sale("s")})`,
  },
  active_customers: {
    label: "Active customers",
    description: "Identified customers with at least one sale order (guests excluded).",
    unit: "count",
    higherIsBetter: true,
    additive: false,
    orders: `count(DISTINCT o.customer_id) FILTER (WHERE ${sale("o")})`,
  },
  new_customers: {
    label: "New customers",
    description:
      "Customers whose first order in the data falls in the period. The first months of data overstate it: earlier purchase history is not in the dataset.",
    unit: "count",
    higherIsBetter: true,
    additive: true,
    orders: "count(*) FILTER (WHERE o.customer_type = 'new')",
  },
  returning_share: {
    label: "Returning-customer share",
    description: "Share of identified customers' sale orders placed by returning customers.",
    unit: "ratio",
    higherIsBetter: true,
    additive: false,
    orders: `count(*) FILTER (WHERE ${sale("o")} AND o.customer_type = 'returning')::numeric
      / nullif(count(*) FILTER (WHERE ${sale("o")} AND o.customer_type <> 'guest'), 0)`,
  },
} as const satisfies Record<string, MetricDefinition>;

export type MetricId = keyof typeof METRICS;
export const METRIC_IDS = Object.keys(METRICS) as MetricId[];

export const metric = (id: MetricId): MetricDefinition => METRICS[id];

/** Whether values per dimension member can be summed into a group value at this level. */
export function isAdditive(id: MetricId, level: "orders" | "lines"): boolean {
  const definition = metric(id);
  return level === "lines"
    ? (definition.linesAdditive ?? definition.additive)
    : definition.additive;
}

/** The SQL expression of a metric at a grain, as float8 (0 for an empty additive slice). */
export function metricExpression(id: MetricId, level: "orders" | "lines"): string {
  const definition = metric(id);
  const expression = level === "orders" ? definition.orders : definition.lines;
  if (!expression) throw new Error(`Metric ${id} is not defined per line`);
  const value = `(${expression})::float8`;
  return definition.additive ? `coalesce(${value}, 0)` : value;
}
