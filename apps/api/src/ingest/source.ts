import { type CellValue, type SheetRow, XlsxFormatError, excelSerialToTimestamp } from "./xlsx.js";

/** The eight source columns, in staging-table order. */
export const SOURCE_COLUMNS = [
  "invoice",
  "stock_code",
  "description",
  "quantity",
  "invoice_ts",
  "price",
  "customer_id",
  "country",
] as const;
export type SourceColumn = (typeof SOURCE_COLUMNS)[number];

/** One source row as text, exactly as it will land in `staging.raw_sales`. */
export type SourceLine = { sheet: string; row: number } & Record<SourceColumn, string | null>;

/** Header spellings of Online Retail (I and II), compared without case, spaces or punctuation. */
const HEADER_ALIASES: Record<string, SourceColumn> = {
  invoice: "invoice",
  invoiceno: "invoice",
  stockcode: "stock_code",
  description: "description",
  quantity: "quantity",
  invoicedate: "invoice_ts",
  price: "price",
  unitprice: "price",
  customerid: "customer_id",
  country: "country",
};

const normalizeHeader = (value: CellValue): string =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Turns workbook rows into source lines. The first non-empty row of each sheet is its
 * header; columns are found by name, so their order in the file does not matter, and a
 * sheet without one of the eight columns is rejected outright. Values stay text: typing
 * and validation happen in SQL, where rejected rows are counted per rule instead of
 * aborting the load.
 */
export async function* toSourceLines(rows: AsyncIterable<SheetRow>): AsyncGenerator<SourceLine> {
  let sheet: string | null = null;
  let positions: Map<SourceColumn, number> | null = null;

  for await (const row of rows) {
    if (row.sheet !== sheet) {
      sheet = row.sheet;
      positions = null;
    }
    if (row.cells.every((cell) => cell === null || cell === "")) continue;

    if (!positions) {
      positions = headerPositions(row);
      continue;
    }
    const line = { sheet: row.sheet, row: row.rowNumber } as SourceLine;
    for (const column of SOURCE_COLUMNS) {
      const cell = row.cells[positions.get(column)!] ?? null;
      line[column] = column === "invoice_ts" ? timestampText(cell) : text(cell);
    }
    yield line;
  }
}

function headerPositions(row: SheetRow): Map<SourceColumn, number> {
  const positions = new Map<SourceColumn, number>();
  row.cells.forEach((cell, index) => {
    const column = HEADER_ALIASES[normalizeHeader(cell)];
    if (column && !positions.has(column)) positions.set(column, index);
  });
  const missing = SOURCE_COLUMNS.filter((column) => !positions.has(column));
  if (missing.length > 0) {
    throw new XlsxFormatError(
      `Sheet "${row.sheet}" row ${row.rowNumber} is not a valid header: missing ${missing.join(", ")}`,
    );
  }
  return positions;
}

function text(cell: CellValue): string | null {
  if (cell === null) return null;
  if (typeof cell === "number") return Number.isInteger(cell) ? cell.toFixed(0) : String(cell);
  return String(cell);
}

/** Dates are Excel serial numbers; text dates are passed through for SQL to validate. */
function timestampText(cell: CellValue): string | null {
  if (typeof cell === "number") {
    try {
      return excelSerialToTimestamp(cell);
    } catch {
      return String(cell);
    }
  }
  return text(cell);
}
