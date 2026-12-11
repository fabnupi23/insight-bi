import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, "must be a postgresql:// connection string"),
  /** Hard limit for one dashboard query; slower queries fail with 503 query_timeout. */
  QUERY_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5_000),
  /** Connections the API may hold (dashboards fire several queries per view). */
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),
  /** Requests per client IP per minute: aggregation queries are not free. */
  API_RATE_LIMIT: z.coerce.number().int().min(1).default(300),
  /** Number of reverse-proxy hops to trust for the client IP (0 = none). */
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type Env = z.infer<typeof envSchema>;

/** Parses and validates configuration. Error messages never include the offending values. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return result.data;
}
