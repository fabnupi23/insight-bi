# Security

InsightBI publishes aggregated sales data through read-only dashboards. The main risks are
SQL injection through filters, resource exhaustion through expensive queries, script injection
in the browser, and leaking credentials or internal errors.

## Threat model and controls

| Risk                                   | Control                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL injection through filters          | All values are bound parameters (Kysely `sql` template). Column names and metric expressions come only from server-side registries (`DIMENSIONS`, `METRICS`), selected by validated enum ids. The only request value inside `sql.raw` is the time grain, after the enum check limits it to `day`, `week` or `month`. |
| Unexpected parameters                  | Strict Zod schemas: unknown parameters, bad enums, impossible dates and oversized lists (> 50 values) are a `400`.                                                                                                                                                                                                   |
| Expensive queries                      | `statement_timeout` per connection (`QUERY_TIMEOUT_MS`, default 5 s) → `503 query_timeout`; result cache; rate limit per client IP (`API_RATE_LIMIT` per minute); bounded `limit` (≤ 50).                                                                                                                            |
| Writes through the API                 | None exist. Only `GET` routes; ingestion is a separate CLI or compose job, serialised by an advisory lock.                                                                                                                                                                                                           |
| Partial or corrupt data published      | Shadow build plus atomic schema swap; a conservation check (rows read = sum of outcomes) must pass before publishing.                                                                                                                                                                                                |
| Tampered source file                   | The UCI workbook is verified against a pinned SHA-256 before loading.                                                                                                                                                                                                                                                |
| XSS                                    | React escaping; no `dangerouslySetInnerHTML`; Content-Security-Policy without `unsafe-inline` (`script-src 'self'; style-src 'self'`), enforced by the end-to-end tests.                                                                                                                                             |
| CSV formula injection                  | Text cells starting with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with `'`.                                                                                                                                                                                                                           |
| Clickjacking, MIME sniffing, referrers | `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` (nginx); helmet defaults on the API.                                                                                                                                                                                     |
| Error and log leakage                  | Unknown errors return a generic `500` with a request id; stack traces and load failure messages are never sent to clients. Configuration errors name the variable, never its value.                                                                                                                                  |
| Spoofed client IPs                     | `TRUST_PROXY` is `0` by default; compose sets it to `1` (one nginx hop) so the rate limit keys on the real client.                                                                                                                                                                                                   |

## Authentication

The dashboards are deliberately **read-only and without login**: they show aggregated data from
a public dataset. Before exposing real business data, put the stack behind an authenticating
reverse proxy or add authentication to the API. Ingestion is not reachable over HTTP.

## Secrets

- No credentials are committed. `.env` files are ignored; `.env.example` and
  `.env.docker.example` hold placeholders only.
- Compose refuses to start without `POSTGRES_PASSWORD`.
- CI uses throwaway credentials for ephemeral database containers, and generates (and masks)
  a random password for the compose smoke test.
- The test suites refuse to run against a database whose name does not end in `_test` (unit and
  integration) or `_e2e` (end to end), because they reset or replace its data.

## Containers

- Both images run as non-root users (`node`; nginx-unprivileged uid 101). CI asserts it.
- The API image contains production dependencies and compiled JavaScript only.
- The database port is not published by compose; only the web port is, bound to `127.0.0.1`.
- Source maps are not served in production (nginx returns `404`).

## Dependencies

`npm audit` runs in CI and fails on high-severity advisories. At release, `npm audit` reports
0 vulnerabilities for production and development dependencies.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository rather than a public issue.
