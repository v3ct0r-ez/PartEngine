# PartEngine

**Enterprise Warehouse Management System for electronic components.**

PartEngine is a modern, multi-user, multi-warehouse system for managing inventories of
electronic components — from a few hundred parts on a Makerspace shelf to **1M+ SKUs**
in a manufacturing operation. It is designed to replace spreadsheets and rival commercial
ERP/WMS tooling, with first-class support for the things that make *electronics* inventory
hard: engineering-unit values (Ω/kΩ/MΩ, pF/nF/µF), per-category technical parameters,
BOMs, and datasheet management.

> **Status — read this first.** This repository is a **production-grade foundation**, not a
> finished 6-month product. The hard, distinctive parts of the spec are *fully implemented and
> tested* (engineering-unit parsing & sorting, natural-language search parsing, the data-driven
> dynamic-form/category engine), the complete data model exists as a Prisma schema, and the
> backend/frontend/infra are scaffolded to be runnable and extended sprint-by-sprint. See
> [`docs/STATUS.md`](docs/STATUS.md) for the honest "done vs. scaffolded vs. todo" matrix.

---

## Monorepo layout

```
partengine/
├── apps/
│   ├── api/          # NestJS + Prisma backend (REST, RBAC, audit, search)
│   ├── web/          # Next.js (App Router) + Tailwind + shadcn/ui frontend
│   └── desktop/      # Electron all-in-one Windows app (bundles PostgreSQL+API+UI)
├── packages/
│   └── core/         # Framework-agnostic domain logic (units, search, schemas)
│                     #   ← the "smart engine", fully unit-tested, shared by api & web
├── infra/            # Docker Compose, Dockerfiles, init scripts
└── docs/             # Architecture, ER diagram, sprint plan, security
```

The `packages/core` split is deliberate: the engineering-unit math and the
search-query parser must produce **identical** results on the server (for sorting/filtering
in SQL) and in the browser (for instant UI feedback). Putting them in a shared, dependency-free
package guarantees one source of truth and lets us test the tricky logic in isolation.

## Quick start

```bash
pnpm install
pnpm docker:up                     # Postgres (+ MinIO/Redis, unused by the API today)
cp .env.example apps/api/.env      # the API and Prisma read apps/api/.env
#   then set JWT_ACCESS_SECRET in apps/api/.env (required): openssl rand -hex 32
pnpm --filter @partengine/core build
pnpm db:generate                   # Prisma client
pnpm db:migrate                    # apply migrations (baseline 0_init)
pnpm dev                           # API on :47600, web on :3000
```

Open http://localhost:3000 — the first launch shows "crea l'account amministratore".
The web app proxies `/api` to `API_PROXY_TARGET` (default `http://127.0.0.1:47600`),
so the API must run on **47600** (as set in `.env.example`) — or set
`API_PROXY_TARGET` when building/starting the web app. The category taxonomy and
the default warehouse are seeded automatically on the API's first start.

Tests: see [`docs/TESTING.md`](docs/TESTING.md).

### Database schema changes (from 1.0.0)

`prisma/migrations/0_init` is the schema shipped with **1.0.0** and is now
**frozen**: installed databases have already applied it, and both runners (Prisma
`migrate deploy` and the desktop runner, `_pe_migrations`) apply each migration
folder only once. Every schema change after 1.0.0 must be a **new** migration:

```bash
# edit apps/api/prisma/schema.prisma, then:
pnpm --filter @partengine/api exec prisma migrate dev --name <change>
```

The generated folder (`<timestamp>_<change>`) sorts after `0_init`, so existing
installations pick it up automatically on the next start/update. Never edit or
rename a migration that has been released.

### Default categories

Add new ones to `packages/core/src/taxonomy.ts`; nothing else is needed. At the
next start every installation gets the ones it has never been offered
(`DefaultCategory`), without touching the categories already there: the user's own
win on the same slug or name, and a deleted one doesn't come back. Don't rename a
released slug (it would be added as a new category). Parameters added to an
existing default category only reach new installations: for the others write a
migration that leaves alone what the user changed, like
`20261228000000_default_parameters`.

## Documentation

| Document | Covers |
|----------|--------|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System architecture & **rationale for every tech choice** |
| [`docs/ER.md`](docs/ER.md) | Entity-relationship diagram (Mermaid) |
| [`docs/SEARCH.md`](docs/SEARCH.md) | Intelligent search + unit-aware sorting design |
| [`docs/DYNAMIC_FIELDS.md`](docs/DYNAMIC_FIELDS.md) | Data-driven category/parameter engine |
| [`docs/SPRINTS.md`](docs/SPRINTS.md) | Delivery plan (sprints, with acceptance criteria) |
| [`docs/SECURITY.md`](docs/SECURITY.md) | RBAC, audit, backup, encryption, rate-limiting |
| [`docs/UPDATES.md`](docs/UPDATES.md) | Auto-update (notify + one-click apply via GitHub Releases) |
| [`docs/DESKTOP.md`](docs/DESKTOP.md) | All-in-one Windows `.exe` (Electron: bundled PostgreSQL+API+UI) |
| [`docs/STATUS.md`](docs/STATUS.md) | What is implemented vs. scaffolded |
| [`docs/TESTING.md`](docs/TESTING.md) | Unit, API integration and e2e tests; CI jobs |

## Tech stack (summary)

Frontend: **Next.js · TypeScript · Tailwind · shadcn/ui · TanStack Query · Zustand**
Backend: **NestJS · TypeScript · Prisma · PostgreSQL** (FTS + `pg_trgm` fuzzy search)
Infra: **Docker Compose · MinIO (S3)** · JWT + RBAC · Vitest + Playwright

Full rationale in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
