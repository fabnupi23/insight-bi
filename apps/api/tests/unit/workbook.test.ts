import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildFixtureParts,
  toExcelSerial,
  writeFixtureWorkbook,
  writeWorkbook,
} from "../../src/ingest/fixture.js";
import { type SourceLine, toSourceLines } from "../../src/ingest/source.js";
import {
  columnIndex,
  excelSerialToTimestamp,
  readXlsxRows,
  type SheetRow,
  XlsxFormatError,
} from "../../src/ingest/xlsx.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "insightbi-xlsx-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

const sheetXml = (rows: string) =>
  `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;

/** A one-sheet workbook with hand-written sheet XML, for cell types the fixture does not use. */
async function workbook(
  name: string,
  rows: string,
  extra: Record<string, string> = {},
): Promise<string> {
  const parts = buildFixtureParts([{ name: "S", lines: [] }]);
  parts.set("xl/worksheets/sheet1.xml", sheetXml(rows));
  for (const [part, content] of Object.entries(extra)) parts.set(part, content);
  const path = join(dir, name);
  await writeWorkbook(path, parts);
  return path;
}

describe("cell helpers", () => {
  it("converts column letters and Excel serial dates", () => {
    expect(columnIndex("A1")).toBe(0);
    expect(columnIndex("Z9")).toBe(25);
    expect(columnIndex("AB12")).toBe(27);
    expect(() => columnIndex("12")).toThrow(XlsxFormatError);
    expect(excelSerialToTimestamp(40513.375)).toBe("2010-12-01 09:00:00");
    expect(excelSerialToTimestamp(toExcelSerial("2011-12-09 12:50"))).toBe("2011-12-09 12:50:00");
    expect(() => excelSerialToTimestamp(0)).toThrow(XlsxFormatError);
  });
});

describe("readXlsxRows", () => {
  it("streams both fixture sheets in workbook order with shared strings resolved", async () => {
    const path = join(dir, "fixture.xlsx");
    await writeFixtureWorkbook(path);
    const rows = await collect(readXlsxRows(path));
    expect(rows.filter((row) => row.sheet === "Year 2009-2010")).toHaveLength(10); // header + 9
    expect(rows.filter((row) => row.sheet === "Year 2010-2011")).toHaveLength(12); // header + 11
    expect(rows[0]!.cells).toEqual([
      "Invoice",
      "StockCode",
      "Description",
      "Quantity",
      "InvoiceDate",
      "Price",
      "Customer ID",
      "Country",
    ]);
    expect(rows[1]).toEqual({
      sheet: "Year 2009-2010",
      rowNumber: 2,
      cells: [
        489001,
        "85123A",
        "WHITE HANGING HEART T-LIGHT HOLDER",
        6,
        toExcelSerial("2010-12-01 09:00"),
        2.55,
        12345,
        "United Kingdom",
      ],
    });
    // A missing cell (guest customer) is null, not shifted.
    expect(rows.find((row) => row.cells[0] === 489003)!.cells[6]).toBeNull();
  });

  it("reads inline strings, booleans, errors and gaps between cells", async () => {
    const path = await workbook(
      "types.xlsx",
      `<row r="1"><c r="A1" t="inlineStr"><is><t>inline</t></is></c><c r="C1" t="b"><v>1</v></c><c r="D1" t="e"><v>#N/A</v></c><c r="E1" t="str"><v>formula</v></c></row>` +
        `<row><c><v>7</v></c></row>`,
    );
    const rows = await collect(readXlsxRows(path));
    expect(rows).toEqual([
      { sheet: "S", rowNumber: 1, cells: ["inline", null, true, null, "formula"] },
      { sheet: "S", rowNumber: 2, cells: [7] },
    ]);
  });

  it("skips phonetic runs in shared strings", async () => {
    const strings = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><r><t>Kan</t></r><r><t>ji</t></r><rPh><t>reading</t></rPh></si></sst>`;
    const path = await workbook("phonetic.xlsx", `<row r="1"><c r="A1" t="s"><v>0</v></c></row>`, {
      "xl/sharedStrings.xml": strings,
    });
    expect((await collect(readXlsxRows(path)))[0]!.cells).toEqual(["Kanji"]);
  });

  it("fails clearly on broken files", async () => {
    const notZip = join(dir, "not-a-zip.xlsx");
    await writeFile(notZip, "plain text");
    await expect(collect(readXlsxRows(notZip))).rejects.toThrow(/Not a valid xlsx/);

    const badString = await workbook(
      "bad-string.xlsx",
      `<row r="1"><c r="A1" t="s"><v>99</v></c></row>`,
    );
    await expect(collect(readXlsxRows(badString))).rejects.toThrow(/Shared string 99/);

    const badNumber = await workbook(
      "bad-number.xlsx",
      `<row r="1"><c r="A1"><v>abc</v></c></row>`,
    );
    await expect(collect(readXlsxRows(badNumber))).rejects.toThrow(/Bad numeric cell/);

    const badXml = await workbook("bad-xml.xlsx", `<row r="1"><c r="A1"><v>1</v></row>`);
    await expect(collect(readXlsxRows(badXml))).rejects.toThrow();

    const parts = buildFixtureParts();
    parts.delete("xl/worksheets/sheet2.xml");
    const missing = join(dir, "missing-part.xlsx");
    await writeWorkbook(missing, parts);
    await expect(collect(readXlsxRows(missing))).rejects.toThrow(
      /Missing part xl\/worksheets\/sheet2.xml/,
    );
  });

  it("applies backpressure on large sheets without losing rows", async () => {
    const rows = Array.from(
      { length: 5_000 },
      (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`,
    ).join("");
    const path = await workbook("large.xlsx", rows);
    let count = 0;
    let last = -1;
    for await (const row of readXlsxRows(path)) {
      count += 1;
      last = row.cells[0] as number;
      if (count % 1_000 === 0) await new Promise((resolve) => setTimeout(resolve, 5)); // slow consumer
    }
    expect(count).toBe(5_000);
    expect(last).toBe(4_999);
  });
});

describe("toSourceLines", () => {
  async function* rows(...items: SheetRow[]): AsyncGenerator<SheetRow> {
    for (const item of items) yield await Promise.resolve(item);
  }
  const header = [
    "InvoiceNo",
    "StockCode",
    "Description",
    "Quantity",
    "InvoiceDate",
    "UnitPrice",
    "CustomerID",
    "Country",
  ];

  it("maps columns by header name (Online Retail I spellings too) and keeps text", async () => {
    const lines = await collect(
      toSourceLines(
        rows(
          { sheet: "A", rowNumber: 1, cells: [] },
          { sheet: "A", rowNumber: 2, cells: [...header].reverse() },
          {
            sheet: "A",
            rowNumber: 3,
            cells: ["France", 12680, 0.85, 40513.375, 12, "DOLLY GIRL", 22, "C536379"],
          },
          {
            sheet: "A",
            rowNumber: 4,
            cells: ["France", null, 1.5, "2011-01-01 10:00", 1, null, "POST", 536380],
          },
        ),
      ),
    );
    expect(lines).toEqual<SourceLine[]>([
      {
        sheet: "A",
        row: 3,
        invoice: "C536379",
        stock_code: "22",
        description: "DOLLY GIRL",
        quantity: "12",
        invoice_ts: "2010-12-01 09:00:00",
        price: "0.85",
        customer_id: "12680",
        country: "France",
      },
      {
        sheet: "A",
        row: 4,
        invoice: "536380",
        stock_code: "POST",
        description: null,
        quantity: "1",
        invoice_ts: "2011-01-01 10:00",
        price: "1.5",
        customer_id: null,
        country: "France",
      },
    ]);
  });

  it("reads a new header for every sheet and rejects a sheet without one of the columns", async () => {
    const lines = await collect(
      toSourceLines(
        rows(
          { sheet: "A", rowNumber: 1, cells: header },
          { sheet: "B", rowNumber: 1, cells: header },
          { sheet: "B", rowNumber: 2, cells: [1, "x", "y", 1, -5, 1, null, "UK"] },
        ),
      ),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]!.invoice_ts).toBe("-5"); // not a date serial: left for SQL to reject

    await expect(
      collect(toSourceLines(rows({ sheet: "A", rowNumber: 1, cells: header.slice(0, 7) }))),
    ).rejects.toThrow(/missing country/);
  });
});
