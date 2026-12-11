export interface ErrorDetail {
  path: string;
  message: string;
}

/** Base class for errors that map to an HTTP response. Messages are safe to show to clients. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Request validation failed", details?: ErrorDetail[]) {
    super(400, "validation_error", message, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(404, "not_found", message);
  }
}

/** No data has been loaded yet: dashboards cannot answer until the first ingestion. */
export class NoDataError extends AppError {
  constructor() {
    super(503, "no_data", "No dataset has been loaded yet. Run the ingestion first.");
  }
}

/** A query ran past the statement timeout. */
export class QueryTimeoutError extends AppError {
  constructor() {
    super(503, "query_timeout", "The query took too long. Narrow the filters and try again.");
  }
}
