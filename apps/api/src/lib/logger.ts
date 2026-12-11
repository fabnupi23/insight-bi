import { type DestinationStream, pino, type Logger } from "pino";

export type { Logger };

/** Creates the JSON logger; `destination` defaults to stdout (tests pass an in-memory stream). */
export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: "insightbi" },
      timestamp: pino.stdTimeFunctions.isoTime,
      // Defence in depth: connection strings and credentials must never reach the logs.
      redact: {
        paths: ["req.headers.authorization", "req.headers.cookie", "databaseUrl", "*.databaseUrl"],
        censor: "[REDACTED]",
      },
    },
    destination,
  );
}
