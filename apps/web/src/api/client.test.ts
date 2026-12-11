import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../lib/query-client";
import { ApiClient, ApiError, toSearch } from "./client";

describe("toSearch", () => {
  it("repeats list keys and omits empty values", () => {
    expect(
      toSearch({
        country: ["France", "UK"],
        from: "2011-01-01",
        to: undefined,
        segment: [],
        q: "",
        limit: 8,
        x: null,
      }),
    ).toBe("?country=France&country=UK&from=2011-01-01&limit=8");
    expect(toSearch({})).toBe("");
  });
});

describe("ApiClient", () => {
  it("requests JSON from the base URL", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(Response.json({ ok: true })));
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.get("/kpis", { metric: ["orders"] })).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/kpis?metric=orders",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
  });

  it("turns error bodies into ApiError with the API's code", async () => {
    const fetchImpl = () =>
      Promise.resolve(
        Response.json(
          { error: { code: "validation_error", message: "from must be a date" } },
          { status: 400 },
        ),
      );
    const client = new ApiClient("/api/v1", fetchImpl);
    const error = await client.get("/kpis").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: "validation_error",
      message: "from must be a date",
    });
  });

  it("copes with error responses that are not JSON", async () => {
    const fetchImpl = () =>
      Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 }));
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.get("/meta")).rejects.toMatchObject({
      status: 502,
      code: "http_error",
      message: "Request failed (502)",
    });
  });

  it("builds CSV links for the same slice", () => {
    expect(new ApiClient().csvUrl("/breakdown", { dimension: "country", country: ["UK"] })).toBe(
      "/api/v1/breakdown?dimension=country&country=UK&format=csv",
    );
  });
});

describe("query client", () => {
  it("retries server errors but not client errors", () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry as (
      count: number,
      error: unknown,
    ) => boolean;
    expect(retry(0, new ApiError(400, "validation_error", "bad"))).toBe(false);
    expect(retry(0, new ApiError(503, "unavailable", "down"))).toBe(true);
    expect(retry(0, new TypeError("network"))).toBe(true);
    expect(retry(2, new TypeError("network"))).toBe(false);
  });
});
