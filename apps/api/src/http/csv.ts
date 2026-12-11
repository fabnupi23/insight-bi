export type CsvCell = string | number | boolean | null | undefined;

/**
 * Characters that make spreadsheet software treat a cell as a formula ("CSV injection").
 * Product descriptions and country names come from the source file, so any of them could
 * start with one; such text cells are prefixed with an apostrophe, which spreadsheets
 * display as text. Numbers are written as numbers (a negative amount is not a formula).
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Byte-order mark: tells Excel the file is UTF-8 (descriptions are not all ASCII). */
export const BOM = String.fromCharCode(0xfeff);

/** RFC 4180 CSV with CRLF line ends and a UTF-8 byte-order mark (so Excel detects UTF-8). */
export function toCsv(header: string[], rows: CsvCell[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return `${BOM}${lines.join("\r\n")}\r\n`;
}
