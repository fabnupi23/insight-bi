import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { type Env, loadEnv } from "../config/env.js";
import { createLogger, type Logger } from "../lib/logger.js";

/** Repository root: this file lives in apps/api/{src,dist}/cli. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

/** Where the downloaded dataset is kept (never committed; see .gitignore). */
export const dataDir = (): string => process.env.DATA_DIR ?? resolve(REPO_ROOT, ".data");

/** Loads `.env` (if any; real environment variables win) and validates the configuration. */
export function setup(): { env: Env; logger: Logger } {
  config({ quiet: true });
  const env = loadEnv();
  return { env, logger: createLogger(env.LOG_LEVEL) };
}

/** Runs a CLI main function: logs a failure (without stack noise for known errors) and sets the exit code. */
export function run(main: () => Promise<void>, logger: () => Logger | undefined): void {
  main().catch((error: unknown) => {
    const log = logger();
    if (log) log.error({ err: error }, "command failed");
    else console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
