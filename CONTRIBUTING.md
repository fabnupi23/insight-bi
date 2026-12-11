# Contributing

## Setup

Requirements: Node.js 22 or 24, PostgreSQL 17 (or Docker).

```bash
npm ci
cp .env.example apps/api/.env   # then edit the connection strings
```

### A throwaway local PostgreSQL cluster (optional)

If you do not want to touch an existing PostgreSQL installation, run a private cluster from the
repository folder (`.local/` is git-ignored):

```bash
# Prompts for a password for the cluster superuser; nothing is written to the repo.
initdb -D .local/pgdata -U postgres --auth=scram-sha-256 --pwprompt
pg_ctl -D .local/pgdata -o "-p 55435" -l .local/pg.log start

psql -p 55435 -U postgres -c "CREATE ROLE insightbi LOGIN PASSWORD 'choose-one'"
for db in insightbi insightbi_test insightbi_e2e; do
  psql -p 55435 -U postgres -c "CREATE DATABASE $db OWNER insightbi"
done
# ...set the three URLs in apps/api/.env, then later:
pg_ctl -D .local/pgdata stop
```

## Everyday commands

| Command                                                       | What it does                                               |
| ------------------------------------------------------------- | ---------------------------------------------------------- |
| `npm run ingest -- --fixture`                                 | Load the 20-line fixture workbook (seconds)                |
| `npm run ingest`                                              | Download, verify and load the real dataset (~80 s)         |
| `npm run ingest -- --file X.xlsx`                             | Load another workbook with the same columns                |
| `npm run dev:api` / `npm run dev:web`                         | API on :3000, dashboards on :5173 (proxying `/api`)        |
| `npm run lint` · `npm run typecheck` · `npm run format:check` | Static checks (CI runs all three)                          |
| `npm test` · `npm run test:coverage`                          | API and web tests, with coverage thresholds                |
| `npm run test:e2e`                                            | Playwright on production builds (needs `E2E_DATABASE_URL`) |
| `node scripts/capture-screenshots.mjs`                        | Regenerate the README screenshots from a running stack     |

The API tests reset the database named in `TEST_DATABASE_URL` and refuse to run unless its
name ends in `_test`; the end-to-end tests do the same with `_e2e`.

## Conventions

- **TypeScript strict** everywhere; ESLint with type-aware rules; Prettier formatting.
- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `ci:`).
- **New metric**: add it to `METRICS` in `apps/api/src/analytics/metrics.ts` with its order-level
  and (if meaningful) line-level SQL and its additivity flags, then extend the fixture
  expectations with a hand-computed value. The API, OpenAPI document and dashboards pick it up
  from `/meta`.
- **New quality rule**: add a step to the classification in `transform.ts`, a case to the
  fixture workbook (`fixture.ts`), and its hand-computed counts to
  `tests/support/fixture-expectations.ts`.
- **Expected values in tests are computed by hand**, never copied from program output.
- **Charts**: every chart needs a table view and a keyboard reading mode, and must not use
  inline styles (the CSP forbids them).

## Pull requests

1. Branch from `main`.
2. Keep `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm test` and
   `npm run test:e2e` green.
3. Describe what changed and why; update the docs and the changelog when behaviour changes.
