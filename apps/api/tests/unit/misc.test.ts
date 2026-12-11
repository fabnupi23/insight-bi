import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { metricExpression } from "../../src/analytics/metrics.js";
import { loadEnv } from "../../src/config/env.js";
import { translateDbError } from "../../src/db/pool.js";
import { toErrorBody } from "../../src/http/middleware/error-handler.js";
import { NoDataError, QueryTimeoutError } from "../../src/lib/errors.js";
import { createLogger } from "../../src/lib/logger.js";

describe("translateDbError", () => {
  it("maps statement timeouts to a 503 and passes other errors through", () => {
    expect(translateDbError({ code: "57014" })).toBeInstanceOf(QueryTimeoutError);
    const other = new Error("boom");
    expect(translateDbError(other)).toBe(other);
  });
});

describe("toErrorBody", () => {
  it("exposes app errors and hides everything else", () => {
    expect(toErrorBody(new NoDataError())).toMatchObject({ status: 503, code: "no_data" });
    expect(toErrorBody(new Error("secret detail"))).toEqual({
      status: 500,
      code: "internal_error",
      message: "Internal server error",
    });
    expect(toErrorBody({ type: "entity.parse.failed" }).code).toBe("invalid_json");
    expect(toErrorBody({ type: "entity.too.large" }).status).toBe(413);
  });
});

describe("loadEnv", () => {
  it("applies defaults and never echoes values in errors", () => {
    const env = loadEnv({ DATABASE_URL: "postgresql://u:p@h/db" });
    expect(env).toMatchObject({
      PORT: 3000,
      QUERY_TIMEOUT_MS: 5000,
      DB_POOL_SIZE: 10,
      API_RATE_LIMIT: 300,
    });
    expect(() => loadEnv({ DATABASE_URL: "mysql://u:hunter2@h/db" })).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ DATABASE_URL: "mysql://u:hunter2@h/db" })).not.toThrow(/hunter2/);
  });
});

describe("logger", () => {
  it("redacts connection strings", () => {
    const chunks: string[] = [];
    const sink = new Writable({
      write: (chunk, _encoding, done) => (chunks.push(String(chunk)), done()),
    });
    createLogger("info", sink).info({ databaseUrl: "postgresql://u:secret@h/db" }, "starting");
    expect(chunks.join("")).toContain("[REDACTED]");
    expect(chunks.join("")).not.toContain("secret");
  });
});

describe("metricExpression", () => {
  it("wraps additive metrics so an empty slice is zero", () => {
    expect(metricExpression("net_revenue", "orders")).toBe("coalesce((sum(o.amount))::float8, 0)");
    expect(metricExpression("return_rate", "orders")).not.toContain("coalesce((");
    expect(() => metricExpression("new_customers", "lines")).toThrow(/not defined per line/);
  });
});
