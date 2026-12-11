import { RFM_SEGMENTS } from "../ingest/transform.js";

/** Every value of `segment` on the facts: the RFM segments, then the two special cases. */
export const SEGMENTS = [...RFM_SEGMENTS, "No purchases", "Guest"] as const;
export type Segment = (typeof SEGMENTS)[number];

export const CUSTOMER_TYPES = ["new", "returning", "guest"] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const GRAINS = ["day", "week", "month"] as const;
export type Grain = (typeof GRAINS)[number];

/**
 * Breakdown dimensions. `column` is a trusted constant (never user input) naming a column
 * that exists on both facts; `product` exists only at line level.
 */
export const DIMENSIONS = {
  country: { label: "Country", column: "country", lineLevelOnly: false },
  segment: { label: "RFM segment", column: "segment", lineLevelOnly: false },
  customer_type: { label: "Customer type", column: "customer_type", lineLevelOnly: false },
  product: { label: "Product", column: "stock_code", lineLevelOnly: true },
} as const;
export type Dimension = keyof typeof DIMENSIONS;
export const DIMENSION_IDS = Object.keys(DIMENSIONS) as Dimension[];
