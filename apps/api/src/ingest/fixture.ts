import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";

/**
 * A small, hand-built workbook with the layout of Online Retail II: two yearly sheets with
 * an overlapping invoice, and one line for every quality rule. Tests, the end-to-end suite,
 * CI and the Docker smoke test load it instead of the real 45 MB download, and every KPI it
 * produces was computed by hand (see tests/support/fixture-expectations.ts).
 *
 * | Line | Invoice  | Outcome          | Why                                            |
 * | ---- | -------- | ---------------- | ---------------------------------------------- |
 * | 1-2  | 489001   | sale             | customer 12345's first order                   |
 * | 3    | 489001   | duplicate_line   | exact copy of line 2                           |
 * | 4    | 489002   | sale             | customer 12346's first order                   |
 * | 5    | 489002   | non_merchandise  | postage                                        |
 * | 6    | 489003   | sale             | guest (no customer id)                         |
 * | 7    | 489004   | invalid_price    | price 0                                        |
 * | 8    | 489005   | stock_adjustment | negative quantity on a normal invoice          |
 * | 9    | 489006   | sale             | also in the second sheet                       |
 * | 10   | 489006   | sheet_overlap    | second-sheet copy of line 9                    |
 * | 11   | C489007  | return           | customer 12346 returns two ornaments           |
 * | 12   | 491000   | sale             | customer 12347; description has stray spaces   |
 * | 13-15| 491001   | sale             | customer 12345 again; 84879 twice at two prices |
 * | 16   | 491002   | sale             | guest                                          |
 * | 17   | C491003  | invalid_return   | positive quantity on a cancellation            |
 * | 18   | 491004   | unparseable      | quantity "n/a"                                 |
 * | 19   | 491005   | sale             | customer 12346 again                           |
 * | 20   | A491006  | non_merchandise  | bad-debt adjustment (stock code B)             |
 */

type Cell = string | number | null;
/** Invoice, StockCode, Description, Quantity, InvoiceDate, Price, Customer ID, Country */
type Line = [Cell, Cell, Cell, Cell, string, Cell, Cell, Cell];

const HEART = "WHITE HANGING HEART T-LIGHT HOLDER";
const CAKESTAND = "REGENCY CAKESTAND 3 TIER";
const BIRD = "ASSORTED COLOUR BIRD ORNAMENT";
const UK = "United Kingdom";

export const FIXTURE_SHEETS: { name: string; lines: Line[] }[] = [
  {
    name: "Year 2009-2010",
    lines: [
      [489001, "85123A", HEART, 6, "2010-12-01 09:00", 2.55, 12345, UK],
      [489001, 22423, CAKESTAND, 2, "2010-12-01 09:00", 12.75, 12345, UK],
      [489001, 22423, CAKESTAND, 2, "2010-12-01 09:00", 12.75, 12345, UK],
      [489002, 84879, BIRD, 12, "2010-12-03 10:30", 1.69, 12346, "France"],
      [489002, "POST", "POSTAGE", 1, "2010-12-03 10:30", 18, 12346, "France"],
      [489003, "85123A", HEART, 4, "2010-12-05 14:00", 2.55, null, UK],
      [489004, 84879, BIRD, 3, "2010-12-06 11:00", 0, 12347, "Germany"],
      [489005, 22423, "damaged", -5, "2010-12-07 12:00", 12.75, null, UK],
      [489006, 84879, BIRD, 24, "2010-12-08 16:15", 1.69, 12345, UK],
    ],
  },
  {
    name: "Year 2010-2011",
    lines: [
      [489006, 84879, BIRD, 24, "2010-12-08 16:15", 1.69, 12345, UK],
      ["C489007", 84879, BIRD, -2, "2011-01-10 09:00", 1.69, 12346, "France"],
      [
        491000,
        "85123A",
        ` ${HEART.replace("HEART", "HEART  ")} `,
        10,
        "2011-01-15 10:00",
        2.55,
        12347,
        "Germany",
      ],
      [491001, 22423, CAKESTAND, 1, "2011-02-02 15:00", 12.75, 12345, UK],
      [491001, 84879, BIRD, 6, "2011-02-02 15:00", 1.69, 12345, UK],
      [491001, 84879, BIRD, 2, "2011-02-02 15:00", 1.45, 12345, UK],
      [491002, "85123A", HEART, 3, "2011-02-20 08:30", 2.55, null, UK],
      ["C491003", 22423, CAKESTAND, 3, "2011-02-21 11:00", 12.75, 12345, UK],
      [491004, 84879, BIRD, "n/a", "2011-03-01 10:00", 1.69, 12346, "France"],
      [491005, 84879, BIRD, 12, "2011-03-05 13:00", 1.69, 12346, "France"],
      ["A491006", "B", "Adjust bad debt", 1, "2011-03-08 10:00", -100, null, UK],
    ],
  },
];

const HEADER = [
  "Invoice",
  "StockCode",
  "Description",
  "Quantity",
  "InvoiceDate",
  "Price",
  "Customer ID",
  "Country",
];

/** "YYYY-MM-DD HH:MM" (UTC wall time) to an Excel serial date, as the real workbook stores it. */
export function toExcelSerial(timestamp: string): number {
  const ms = Date.parse(`${timestamp.replace(" ", "T")}:00Z`);
  if (Number.isNaN(ms)) throw new Error(`Bad fixture timestamp: ${timestamp}`);
  return ms / 86_400_000 + 25_569;
}

const escapeXml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Builds the workbook XML parts: text in a shared-strings table, numbers inline. */
export function buildFixtureParts(sheets = FIXTURE_SHEETS): Map<string, string> {
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const shared = (value: string): number => {
    let index = stringIndex.get(value);
    if (index === undefined) {
      index = strings.length;
      strings.push(value);
      stringIndex.set(value, index);
    }
    return index;
  };
  const cell = (value: Cell, ref: string): string => {
    if (value === null) return "";
    if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
    return `<c r="${ref}" t="s"><v>${shared(value)}</v></c>`;
  };

  const parts = new Map<string, string>();
  sheets.forEach((sheet, sheetIndex) => {
    const rows = [
      HEADER as Cell[],
      ...sheet.lines.map((line) =>
        line.map((value, i) => (i === 4 ? toExcelSerial(value as string) : value)),
      ),
    ];
    const xml = rows
      .map(
        (row, r) =>
          `<row r="${r + 1}">${row.map((value, c) => cell(value, `${columnName(c)}${r + 1}`)).join("")}</row>`,
      )
      .join("");
    parts.set(
      `xl/worksheets/sheet${sheetIndex + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xml}</sheetData></worksheet>`,
    );
  });

  const sheetEntries = sheets
    .map(
      (sheet, i) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  const sheetRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("");
  const sheetTypes = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("");

  parts.set(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${sheetTypes}</Types>`,
  );
  parts.set(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  parts.set(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetEntries}</sheets></workbook>`,
  );
  parts.set(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  );
  parts.set(
    "xl/sharedStrings.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join("")}</sst>`,
  );
  return parts;
}

/** Writes the given parts as a zip (an `.xlsx`) to `path`. */
export async function writeWorkbook(path: string, parts: Map<string, string>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const zip = new yazl.ZipFile();
  for (const [name, content] of parts) zip.addBuffer(Buffer.from(content, "utf8"), name);
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(path));
}

/** Writes the fixture workbook to `path`. */
export function writeFixtureWorkbook(path: string): Promise<void> {
  return writeWorkbook(path, buildFixtureParts());
}
