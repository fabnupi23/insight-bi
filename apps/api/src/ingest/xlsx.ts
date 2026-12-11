import type { Readable } from "node:stream";
import { SaxesParser } from "saxes";
import yauzl from "yauzl";

/** A raw cell value as stored in the workbook (dates are Excel serial numbers). */
export type CellValue = string | number | boolean | null;

export interface SheetRow {
  sheet: string;
  /** 1-based row number in the sheet. */
  rowNumber: number;
  /** Cell values by 0-based column index (column A = 0); missing cells are null. */
  cells: CellValue[];
}

export class XlsxFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XlsxFormatError";
  }
}

/** Rows buffered before the file stream is paused (backpressure). */
const HIGH_WATER_ROWS = 2_000;

/**
 * Streams the rows of every worksheet of an `.xlsx` file, in workbook order.
 *
 * An `.xlsx` is a zip of XML parts. Only the shared-strings table is held in memory (it is
 * needed to resolve text cells); each sheet is parsed as a stream of SAX events, and the
 * file stream is paused whenever the consumer falls behind, so memory stays flat however
 * many rows a sheet has. Values are returned raw: the caller knows which columns hold dates
 * and converts Excel serial numbers itself (see `excelSerialToTimestamp`).
 */
export async function* readXlsxRows(path: string): AsyncGenerator<SheetRow> {
  const zip = await openZip(path);
  try {
    const entries = await listEntries(zip);
    const read = (name: string): Promise<Readable> => {
      const entry = entries.get(name);
      if (!entry) throw new XlsxFormatError(`Missing part ${name}`);
      return openEntry(zip, entry);
    };

    const sheets = await readSheetList(
      await read("xl/workbook.xml"),
      await read("xl/_rels/workbook.xml.rels"),
    );
    const sharedStrings = entries.has("xl/sharedStrings.xml")
      ? await readSharedStrings(await read("xl/sharedStrings.xml"))
      : [];

    for (const sheet of sheets) {
      yield* streamSheet(sheet.name, await read(sheet.path), sharedStrings);
    }
  } finally {
    zip.close();
  }
}

/** Converts an Excel serial date (days since 1899-12-30, 1900 system) to "YYYY-MM-DD HH:MM:SS". */
export function excelSerialToTimestamp(serial: number): string {
  if (!Number.isFinite(serial) || serial < 1) {
    throw new XlsxFormatError(`Not an Excel date serial: ${serial}`);
  }
  // Round to the second: serials carry floating-point noise in their fractional part.
  const ms = Math.round((serial - 25_569) * 86_400) * 1000;
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/** Column index from a cell reference: "A1" -> 0, "AB12" -> 27. */
export function columnIndex(ref: string): number {
  let index = 0;
  for (const char of ref) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  if (index === 0) throw new XlsxFormatError(`Bad cell reference: ${ref}`);
  return index - 1;
}

// ------------------------------------------------------------------ workbook parts

interface SheetPart {
  name: string;
  path: string;
}

async function readSheetList(workbook: Readable, rels: Readable): Promise<SheetPart[]> {
  const order: { name: string; relId: string }[] = [];
  await parseXml(workbook, (tag) => {
    if (tag.name === "sheet") {
      const relId = tag.attributes["r:id"];
      if (tag.attributes.name && relId) order.push({ name: tag.attributes.name, relId });
    }
  });
  const targets = new Map<string, string>();
  await parseXml(rels, (tag) => {
    if (tag.name === "Relationship" && tag.attributes.Id && tag.attributes.Target) {
      targets.set(tag.attributes.Id, tag.attributes.Target);
    }
  });
  return order.map(({ name, relId }) => {
    const target = targets.get(relId);
    if (!target) throw new XlsxFormatError(`Sheet "${name}" has no part`);
    // Targets are relative to xl/ ("worksheets/sheet1.xml") or absolute ("/xl/...").
    return { name, path: target.startsWith("/") ? target.slice(1) : `xl/${target}` };
  });
}

async function readSharedStrings(stream: Readable): Promise<string[]> {
  const strings: string[] = [];
  let current: string | null = null;
  let inText = false;
  let inPhonetic = false;
  await parseXml(
    stream,
    (tag) => {
      if (tag.name === "si") current = "";
      else if (tag.name === "rPh") inPhonetic = true;
      else if (tag.name === "t" && !inPhonetic) inText = true;
    },
    (text) => {
      if (inText && current !== null) current += text;
    },
    (name) => {
      if (name === "t") inText = false;
      else if (name === "rPh") inPhonetic = false;
      else if (name === "si") {
        strings.push(current ?? "");
        current = null;
      }
    },
  );
  return strings;
}

async function* streamSheet(
  sheet: string,
  stream: Readable,
  sharedStrings: readonly string[],
): AsyncGenerator<SheetRow> {
  const queue: SheetRow[] = [];
  let done = false;
  let failure: unknown = null;
  let wake: (() => void) | null = null;
  const notify = () => {
    wake?.();
    wake = null;
  };

  let row: SheetRow | null = null;
  let cellColumn = 0;
  let cellType = "n";
  let value: string | null = null;
  let capture = false;
  let nextRow = 1;

  const parser = new SaxesParser();
  parser.on("opentag", (tag) => {
    const attributes = tag.attributes as Record<string, string>;
    switch (tag.name) {
      case "row": {
        const number = attributes.r ? Number(attributes.r) : nextRow;
        row = { sheet, rowNumber: number, cells: [] };
        nextRow = number + 1;
        cellColumn = 0;
        break;
      }
      case "c":
        cellColumn = attributes.r ? columnIndex(attributes.r) : cellColumn;
        cellType = attributes.t ?? "n";
        value = null;
        break;
      case "v":
      case "t":
        capture = true;
        value ??= "";
        break;
    }
  });
  parser.on("text", (text) => {
    if (capture) value += text;
  });
  parser.on("closetag", (tag) => {
    switch (tag.name) {
      case "v":
      case "t":
        capture = false;
        break;
      case "c":
        if (row) {
          while (row.cells.length < cellColumn) row.cells.push(null);
          row.cells[cellColumn] = convert(cellType, value, sharedStrings);
        }
        cellColumn += 1;
        break;
      case "row":
        if (row) {
          queue.push(row);
          row = null;
          if (queue.length >= HIGH_WATER_ROWS) stream.pause();
          notify();
        }
        break;
    }
  });
  parser.on("error", (error) => {
    failure = error;
    notify();
  });

  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    try {
      parser.write(chunk);
    } catch (error) {
      failure = error;
      stream.destroy();
      notify();
    }
  });
  stream.on("end", () => {
    try {
      parser.close();
    } catch (error) {
      failure ??= error;
    }
    done = true;
    notify();
  });
  stream.on("error", (error) => {
    failure = error;
    notify();
  });

  try {
    for (;;) {
      if (failure)
        throw failure instanceof Error ? failure : new XlsxFormatError("Unreadable sheet");
      const next = queue.shift();
      if (next) {
        if (queue.length < HIGH_WATER_ROWS / 2 && stream.isPaused()) stream.resume();
        yield next;
        continue;
      }
      if (done) return;
      if (stream.isPaused()) stream.resume();
      await new Promise<void>((resolve) => (wake = resolve));
    }
  } finally {
    // The consumer may stop early (break / error): release the entry stream.
    stream.destroy();
  }
}

function convert(type: string, raw: string | null, sharedStrings: readonly string[]): CellValue {
  if (raw === null) return null;
  switch (type) {
    case "s": {
      const text = sharedStrings[Number(raw)];
      if (text === undefined) throw new XlsxFormatError(`Shared string ${raw} does not exist`);
      return text;
    }
    case "str":
    case "inlineStr":
      return raw;
    case "b":
      return raw === "1";
    case "e":
      return null;
    default: {
      const number = Number(raw);
      if (Number.isNaN(number)) throw new XlsxFormatError(`Bad numeric cell: ${raw}`);
      return number;
    }
  }
}

// ------------------------------------------------------------------ xml + zip helpers

interface Tag {
  name: string;
  attributes: Record<string, string>;
}

function parseXml(
  stream: Readable,
  onOpen: (tag: Tag) => void,
  onText?: (text: string) => void,
  onClose?: (name: string) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const parser = new SaxesParser();
    parser.on("opentag", (tag) => onOpen({ name: tag.name, attributes: tag.attributes }));
    if (onText) parser.on("text", onText);
    if (onClose) parser.on("closetag", (tag) => onClose(tag.name));
    parser.on("error", reject);
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      try {
        parser.write(chunk);
      } catch (error) {
        stream.destroy();
        reject(error instanceof Error ? error : new XlsxFormatError(String(error)));
      }
    });
    stream.on("end", () => {
      try {
        parser.close();
        resolve();
      } catch (error) {
        reject(error instanceof Error ? error : new XlsxFormatError(String(error)));
      }
    });
    stream.on("error", reject);
  });
}

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (error, zip) => {
      if (error) reject(new XlsxFormatError(`Not a valid xlsx/zip file: ${error.message}`));
      else resolve(zip);
    });
  });
}

function listEntries(zip: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>();
    zip.on("entry", (entry: yauzl.Entry) => {
      entries.set(entry.fileName, entry);
      zip.readEntry();
    });
    zip.once("end", () => resolve(entries));
    zip.once("error", reject);
    zip.readEntry();
  });
}

function openEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error) reject(error);
      else resolve(stream);
    });
  });
}
