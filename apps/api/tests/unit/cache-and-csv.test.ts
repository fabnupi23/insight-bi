import { describe, expect, it } from "vitest";
import { etagFor, LruCache, matchesEtag, stableStringify } from "../../src/http/cache.js";
import { BOM, csvCell, toCsv } from "../../src/http/csv.js";

describe("LruCache", () => {
  it("evicts the least recently used entry", () => {
    const cache = new LruCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1); // "b" is now the oldest
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
    expect(cache.size).toBe(2);
  });

  it("replaces an existing key without growing", () => {
    const cache = new LruCache<number>(2);
    cache.set("a", 1);
    cache.set("a", 2);
    expect(cache.get("a")).toBe(2);
    expect(cache.size).toBe(1);
  });
});

describe("cache keys and ETags", () => {
  it("serializes objects independently of key order and drops undefined", () => {
    expect(stableStringify({ b: [1, "x"], a: { d: null, c: true }, e: undefined })).toBe(
      '{"a":{"c":true,"d":null},"b":[1,"x"]}',
    );
    expect(stableStringify({ y: 1, x: 2 })).toBe(stableStringify({ x: 2, y: 1 }));
  });

  it("produces weak validators that match lists and wildcards", () => {
    const etag = etagFor("kpis|1|{}");
    expect(etag).toMatch(/^W\/"[\w-]{27}"$/);
    expect(etagFor("kpis|2|{}")).not.toBe(etag);
    expect(matchesEtag(etag, etag)).toBe(true);
    expect(matchesEtag(`"other", ${etag.slice(2)}`, etag)).toBe(true);
    expect(matchesEtag("*", etag)).toBe(true);
    expect(matchesEtag('"other"', etag)).toBe(false);
    expect(matchesEtag(undefined, etag)).toBe(false);
  });
});

describe("CSV export", () => {
  it("neutralizes cells that spreadsheets would run as formulas", () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-2")).toBe("'-2");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("\tcmd")).toBe("'\tcmd");
  });

  it("keeps numbers as numbers, including negative amounts", () => {
    expect(csvCell(-3.38)).toBe("-3.38");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(null)).toBe("");
    expect(csvCell(true)).toBe("true");
  });

  it("quotes separators, quotes, line breaks and edge spaces", () => {
    expect(csvCell('PAPER CHAIN KIT 50\'S, "RETRO"')).toBe('"PAPER CHAIN KIT 50\'S, ""RETRO"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell(" padded ")).toBe('" padded "');
    expect(csvCell("plain")).toBe("plain");
  });

  it("writes a BOM and CRLF line ends", () => {
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe(BOM + "a,b\r\n1,x\r\n");
  });
});
