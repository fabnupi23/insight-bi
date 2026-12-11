import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DATASET,
  DatasetError,
  ensureDataset,
  extractEntry,
  sha256File,
} from "../../src/ingest/dataset.js";
import { writeWorkbook } from "../../src/ingest/fixture.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "insightbi-dataset-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
const response = (body: string, status = 200) =>
  new Response(status === 200 ? body : null, { status });

describe("dataset download", () => {
  it("hashes files with SHA-256", async () => {
    const path = join(dir, "abc.txt");
    await writeFile(path, "abc");
    expect(await sha256File(path)).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("deletes a download whose checksum does not match the pinned file", async () => {
    const messages: string[] = [];
    await expect(
      ensureDataset(dir, {
        fetchImpl: () => Promise.resolve(response("not the dataset")),
        log: (message) => messages.push(message),
      }),
    ).rejects.toThrow(DatasetError);
    expect(messages[0]).toContain(DATASET.url);
    expect(await exists(join(dir, DATASET.zipFile))).toBe(false);
    expect(await exists(join(dir, `${DATASET.zipFile}.partial`))).toBe(false);
  });

  it("verifies an existing archive before using it", async () => {
    await writeFile(join(dir, DATASET.zipFile), "tampered");
    await expect(
      ensureDataset(dir, { fetchImpl: () => Promise.resolve(response("")) }),
    ).rejects.toThrow(/Checksum mismatch/);
    expect(await exists(join(dir, DATASET.zipFile))).toBe(false);
  });

  it("reports HTTP failures", async () => {
    await expect(
      ensureDataset(dir, { fetchImpl: () => Promise.resolve(response("", 503)) }),
    ).rejects.toThrow("Download failed: HTTP 503");
  });
});

describe("extractEntry", () => {
  it("extracts one entry and reports a missing one", async () => {
    const zip = join(dir, "archive.zip");
    await writeWorkbook(
      zip,
      new Map([
        ["a.txt", "first"],
        ["b.txt", "second"],
      ]),
    );
    await extractEntry(zip, "b.txt", join(dir, "out", "b.txt"));
    expect(await readFile(join(dir, "out", "b.txt"), "utf8")).toBe("second");
    await expect(extractEntry(zip, "c.txt", join(dir, "c.txt"))).rejects.toThrow(/c.txt/);
    await expect(
      extractEntry(join(dir, "missing.zip"), "a.txt", join(dir, "a.txt")),
    ).rejects.toThrow();
  });
});
