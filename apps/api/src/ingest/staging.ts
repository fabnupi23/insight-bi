import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { from as copyFrom } from "pg-copy-streams";
import type { PoolClient } from "../db/pool.js";
import { SOURCE_COLUMNS, type SourceLine } from "./source.js";

/** CSV field for COPY: NULL is an empty unquoted field, text is always quoted. */
function field(value: string | null): string {
  if (value === null) return "";
  return `"${value.replaceAll('"', '""')}"`;
}

/**
 * Bulk-loads source lines into `staging.raw_sales` with `COPY ... FROM STDIN` (an order of
 * magnitude faster than inserts), replacing what was there. Returns the number of rows.
 */
export async function loadStaging(
  client: PoolClient,
  lines: AsyncIterable<SourceLine>,
): Promise<number> {
  await client.query("TRUNCATE staging.raw_sales");
  let count = 0;
  async function* csv(): AsyncGenerator<string> {
    let batch = "";
    for await (const line of lines) {
      count += 1;
      batch += `${field(line.sheet)},${line.row},${SOURCE_COLUMNS.map((c) => field(line[c])).join(",")}\n`;
      if (batch.length > 64 * 1024) {
        yield batch;
        batch = "";
      }
    }
    if (batch) yield batch;
  }
  const columns = ["source_sheet", "source_row", ...SOURCE_COLUMNS].join(", ");
  const copy = client.query(
    copyFrom(`COPY staging.raw_sales (${columns}) FROM STDIN WITH (FORMAT csv)`),
  );
  await pipeline(Readable.from(csv()), copy);
  return count;
}
