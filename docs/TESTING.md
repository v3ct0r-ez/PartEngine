# Testing

Three layers, from fastest to most complete.

## 1. Unit tests — `packages/core`

Pure domain logic (units, naming/codes, search parser, validation, alerts, BOM).

```bash
pnpm --filter @partengine/core test            # run
pnpm --filter @partengine/core test:coverage   # + coverage gate (fails below thresholds)
```

The gate lives in `packages/core/vitest.config.ts` (`coverage.thresholds`):
lines/statements/functions ≥ 80 %, branches ≥ 70 %. CI runs `test:coverage`.

## 2. API integration tests — `apps/api/test`

The real services (inventory, purchasing, BOM, notifications, components/search,
categories, auth) against a **real PostgreSQL**. Before the run, the public
schema of `TEST_DATABASE_URL` is **dropped and rebuilt** from
`prisma/migrations/0_init` — point it at a throwaway database.

```bash
# e.g. with the dev compose stack running (pnpm docker:up):
docker exec partengine-db createdb -U partengine partengine_test
TEST_DATABASE_URL=postgresql://partengine:partengine@localhost:5432/partengine_test \
  pnpm --filter @partengine/api test
```

Without `TEST_DATABASE_URL` the suites are **skipped** (shown as skipped, exit 0),
so `pnpm test` at the root still works without a database. CI provides a
Postgres service and runs them on every push.

What they guard (regressions found and fixed in this area):
reservations really hold stock; concurrent withdrawals can't oversell;
purchase-order receiving is atomic (double click, repeated line) and releases
on-order at the submit location; cancel; BOM allocation across duplicate lines;
alert lifecycle (acknowledged ≠ resolved); soft-deleted parts; parameter search
with tolerance and pF precision; multi-word search; cursor pagination returns
every row exactly once; projection rebuild on field changes; auth setup once,
DB-sourced roles, immediate deactivation.

## 3. End-to-end — `apps/web/e2e` (Playwright)

Needs the full stack: Postgres + API on **47600** + web.

```bash
pnpm --filter @partengine/web exec playwright install chromium   # once
# with API (47600) and web (3000) running, e.g. `pnpm dev`:
E2E_NO_SERVER=1 pnpm test:e2e
```

`e2e/global-setup.ts` signs in **once** (performing first-run setup on an empty
database) and saves the session in `e2e/.auth/` (git-ignored); authenticated
specs reuse it, so parallel workers never race on the first-admin setup.
Credentials: `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` (defaults in
`e2e/helpers.ts`). Set `PW_CHROMIUM_PATH` to use a system Chromium when
Playwright's own browser build isn't installed.

## CI (`.github/workflows/ci.yml`)

- **build-test**: core tests + coverage gate, typecheck of core/api/web/desktop,
  API integration tests (Postgres service), full build.
- **e2e**: migrates a fresh DB, starts API + web, runs Playwright.
- **package-smoke** (Windows): same bundling as the release + an unpacked
  `electron-builder --dir` build, so packaging breaks show up before a tag.

`desktop-release.yml` calls this workflow first: a tag is built and published
only if all of it passes.
