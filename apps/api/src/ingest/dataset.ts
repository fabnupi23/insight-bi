import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";

/**
 * The source dataset: "Online Retail II" by Daqing Chen, UCI Machine Learning Repository,
 * https://doi.org/10.24432/C5CG6D, licensed CC BY 4.0. It is downloaded on demand and never
 * committed. The checksum pins the exact file every number in the documentation comes from:
 * if UCI ever republishes a different file, the download fails instead of silently loading
 * other data.
 */
export const DATASET = {
  name: "Online Retail II",
  citation:
    "Chen, D. (2012). Online Retail II [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D",
  license: "CC BY 4.0",
  url: "https://archive.ics.uci.edu/static/public/502/online+retail+ii.zip",
  zipSha256: "572e36277c2390fbfde10664750731e0a86f55e33470d91919085f0408e67bfb",
  zipBytes: 45_622_418,
  zipFile: "online_retail_II.zip",
  xlsxFile: "online_retail_II.xlsx",
} as const;

export class DatasetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatasetError";
  }
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/**
 * Makes sure `<dir>/online_retail_II.xlsx` exists and comes from the pinned archive:
 * downloads the zip (to a temporary name, renamed only once complete and verified),
 * checks its SHA-256, and extracts the workbook. Returns the workbook path.
 */
export async function ensureDataset(
  dir: string,
  options: { fetchImpl?: typeof fetch; log?: (message: string) => void } = {},
): Promise<string> {
  const { fetchImpl = fetch, log = () => undefined } = options;
  await mkdir(dir, { recursive: true });
  const zipPath = join(dir, DATASET.zipFile);
  const xlsxPath = join(dir, DATASET.xlsxFile);

  if (!(await exists(zipPath))) {
    log(`Downloading ${DATASET.url}`);
    const response = await fetchImpl(DATASET.url);
    if (!response.ok || !response.body) {
      throw new DatasetError(`Download failed: HTTP ${response.status}`);
    }
    const partial = `${zipPath}.partial`;
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    await verify(partial);
    await rename(partial, zipPath);
  } else {
    await verify(zipPath);
  }

  if (!(await exists(xlsxPath))) {
    log(`Extracting ${DATASET.xlsxFile}`);
    await extractEntry(zipPath, DATASET.xlsxFile, xlsxPath);
  }
  return xlsxPath;
}

async function verify(path: string): Promise<void> {
  const actual = await sha256File(path);
  if (actual !== DATASET.zipSha256) {
    await rm(path, { force: true });
    throw new DatasetError(
      `Checksum mismatch for ${DATASET.zipFile}: expected ${DATASET.zipSha256}, got ${actual}. ` +
        "The file was deleted; the source may have changed.",
    );
  }
}

/** Extracts one file of a zip archive to `destination` (written atomically). */
export function extractEntry(
  zipPath: string,
  entryName: string,
  destination: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zip) => {
      if (openError) {
        reject(openError);
        return;
      }
      let found = false;
      zip.on("entry", (entry: yauzl.Entry) => {
        if (entry.fileName !== entryName) {
          zip.readEntry();
          return;
        }
        found = true;
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) {
            reject(streamError);
            return;
          }
          const partial = `${destination}.partial`;
          mkdir(dirname(destination), { recursive: true })
            .then(() => pipeline(stream, createWriteStream(partial)))
            .then(() => rename(partial, destination))
            .then(() => {
              zip.close();
              resolve();
            }, reject);
        });
      });
      zip.on("end", () => {
        if (!found) reject(new DatasetError(`${entryName} not found in ${zipPath}`));
      });
      zip.on("error", reject);
      zip.readEntry();
    });
  });
}
