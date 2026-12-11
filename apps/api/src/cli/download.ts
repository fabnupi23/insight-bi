import { DATASET, ensureDataset } from "../ingest/dataset.js";
import { dataDir } from "./shared.js";

/** Downloads and verifies the UCI dataset. Needs no database or configuration. */
async function main(): Promise<void> {
  const path = await ensureDataset(dataDir(), { log: (message) => console.log(message) });
  console.log(`${DATASET.name} ready: ${path}`);
  console.log(`License ${DATASET.license}. Cite as: ${DATASET.citation}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
