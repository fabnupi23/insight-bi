/** A failed API call, carrying the API's error code (validation_error, no_data, ...). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type QueryValue = string | number | readonly string[] | undefined | null;
export type Query = Record<string, QueryValue>;

/** Query string with repeated keys for lists (`country=A&country=B`), empty values omitted. */
export function toSearch(query: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value))
      for (const item of value as readonly string[]) params.append(key, item);
    else params.append(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Read-only client for /api/v1. Injectable fetch keeps tests free of network access. */
export class ApiClient {
  constructor(
    readonly baseUrl = "/api/v1",
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  async get<T>(path: string, query: Query = {}, signal?: AbortSignal): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}${toSearch(query)}`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string; message?: string };
      } | null;
      throw new ApiError(
        response.status,
        body?.error?.code ?? "http_error",
        body?.error?.message ?? `Request failed (${response.status})`,
      );
    }
    return (await response.json()) as T;
  }

  /** Link for a CSV download of the same view (the browser handles the file). */
  csvUrl(path: string, query: Query): string {
    return `${this.baseUrl}${path}${toSearch({ ...query, format: "csv" })}`;
  }
}

export const api = new ApiClient();
