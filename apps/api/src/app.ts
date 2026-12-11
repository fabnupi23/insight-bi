import express, { type Express } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { getDataState } from "./analytics/queries.js";
import type { Env } from "./config/env.js";
import type { Db } from "./db/database.js";
import { LruCache } from "./http/cache.js";
import { errorHandler, notFoundHandler } from "./http/middleware/error-handler.js";
import { requestLogging } from "./http/middleware/request-logging.js";
import { buildOpenApiDocument } from "./http/openapi.js";
import { analyticsRouter } from "./http/routes.js";
import { NoDataError } from "./lib/errors.js";
import type { Logger } from "./lib/logger.js";
import { VERSION } from "./version.js";

export interface AppDependencies {
  env: Pick<Env, "API_RATE_LIMIT" | "TRUST_PROXY">;
  db: Db;
  logger: Logger;
  /** Responses kept in memory (keyed by data version, so never stale). */
  cacheEntries?: number;
}

/** Application factory: collaborators are injected, which keeps tests isolated. */
export function createApp({ env, db, logger, cacheEntries = 500 }: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");
  // ETags are computed from the data version, not by hashing each body.
  app.set("etag", false);
  app.set("trust proxy", env.TRUST_PROXY);
  app.set("query parser", "simple");

  app.use(requestLogging(logger));
  app.use(helmet());

  /** Liveness and readiness: 200 when the database answers, with the published version if any. */
  app.get("/health", async (_req, res) => {
    try {
      const state = await getDataState(db);
      res.json({ status: "ok", database: "ok", dataVersion: state.dataVersion, version: VERSION });
    } catch (error) {
      if (error instanceof NoDataError) {
        res.json({ status: "ok", database: "ok", dataVersion: null, version: VERSION });
        return;
      }
      logger.error({ err: error }, "health check failed");
      res.status(503).json({ status: "degraded", database: "unavailable", version: VERSION });
    }
  });

  const openApi = buildOpenApiDocument(VERSION);
  app.get("/api/openapi.json", (_req, res) => {
    res.json(openApi);
  });
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApi));

  const limiter = rateLimit({
    windowMs: 60_000,
    limit: env.API_RATE_LIMIT,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: "rate_limited",
          message: "Too many requests. Try again in a minute.",
          requestId: typeof req.id === "string" ? req.id : "",
        },
      });
    },
  });
  app.use("/api/v1", limiter, analyticsRouter(db, new LruCache(cacheEntries)));

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
