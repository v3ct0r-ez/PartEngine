# Implementation status — honest matrix

This repo is a **foundation**. Below is exactly what exists vs. what is scaffolded vs. todo,
mapped to the original spec. No vaporware.

Legend: ✅ implemented & tested · 🟡 scaffolded (structure + key code, not feature-complete) · ⬜ designed, not built

| Area | State | Notes |
|------|-------|-------|
| Monorepo, tooling, Docker infra | ✅ | workspace, compose (Postgres+MinIO), Dockerfiles present |
| Prisma data model (all entities) | ✅ | full schema; FTS/trgm via raw-SQL migration (documented) |
| Engineering-unit parser & sorter | ✅ | `packages/core`, 10 tests; Ω/kΩ/MΩ, pF/nF/µF, EIA notation |
| Natural-language search parser | ✅ | `packages/core`, 5 tests; "resistenza 10k 1% 0603"; aware of custom categories |
| Data-driven category taxonomy | ✅ | 2-level groups→categories (10 groups, ~45 categories, English slugs) with per-category recognition fields + code prefix; variant types as ENUM (dielectric/diode type/motor type); seeded, fully editable (add/edit groups, categories, fields, prefix) |
| Parameter validation + projection | ✅ | `packages/core`, drives forms + indexed sort |
| NestJS app skeleton + modules | ✅ | bootstrap, config, global validation + Prisma exception filter, all feature modules implemented |
| Auth (JWT + refresh) & RBAC guard | ✅ | Sprint 1: JWT+rotating refresh, argon2, RolesGuard, per-warehouse access (WarehouseAccessService), admin users/grant endpoints, /auth/me |
| Audit interceptor | ✅ | global interceptor persists user/op/new/reason/ip on every mutation |
| Component CRUD + search endpoint | ✅ | Sprint 10: create/update/delete + search; unified Components hub (list → component card with Warehouse tab + Edit); auto-generated internal code & name (editable); dynamic per-category params |
| Search, filters & listing | ✅ | Sprint 3: category + range filters, cursor pagination, unit-aware server-side sort (orders by indexed base-SI magnitude); sortable "Valore" column |
| Category management (admin) | ✅ | Sprint 10: create categories + add/edit/delete recognition fields, no code; UI at /categories; API categories(+fields) CRUD |
| Manufacturers | ✅ | list/create API (upsert by name) + inline "Produttore" select in the component editor (closes Sprint 2) |
| Next.js app + key components | ✅ | full App-Router UI: components hub, categories, ubicazioni, movimenti, BOM, fornitori, produttori, ordini, utenti, impostazioni; in-app dialog/toast + error boundary |
| Persistent memory (prefs/views/recent) | ✅ | `/me` API: preferences (theme/language/uiState), saved views (CRUD + default, per scope), recent items (deduped, capped); UI: theme selector in the account menu, saved views + recent searches on the Components page |
| Inventory & movements | ✅ | Sprint 4: IN/OUT/TRANSFER/ADJUST txns, concurrency-safe no-oversell guarded on *available* stock (reservations really hold parts), reserve/release, location tree, stock rollup + health; UI page; core tests + API integration tests on a real Postgres (reservations, concurrent withdrawals, soft delete) |
| Physical inventory (stock count) | ✅ | `/inventory-counts`: sessions on a whole warehouse or one main location + slots, snapshot of expected stock, count entry (keyboard/scanner friendly, filters, found items), atomic apply as ADJUSTMENT movements computed on the *current* quantity (uncounted lines untouched, counted < reserved refused), cancel; 8 API integration tests. See [`INVENTORY_COUNT.md`](INVENTORY_COUNT.md) |
| Auto-update system | ✅ | notify + one-click apply via GitHub Releases; semver compare (6 tests), gated/audited apply, backup-first updater script, admin banner; see docs/UPDATES.md |
| Update verifier (`.exe`) | ✅ | standalone CLI → Windows .exe (PE32+ verified); logic/mock/check/gating commands; tools/update-verifier |
| Desktop all-in-one (Electron) | ✅ | apps/desktop launcher fully implemented (embedded Postgres → migrate → API health-gated → Next → window/tray, local/LAN, graceful shutdown) + electron-updater wired (check/download/install via GitHub Releases, IPC bridge, desktop-aware banner); installer built in CI on a Windows runner. See docs/DESKTOP.md |
| Suppliers / purchasing | ✅ | Sprint 5 + economic UI: suppliers page, **Ordini** page (create→submit→receive, updates stock + avg/last price), per-supplier prices on the component card; **riordino sotto scorta** (suggestions counting reserved/on-order/draft quantities, preferred→cheapest supplier, MOQ; one draft PO per supplier) |
| Economic data | ✅ | component prices (avg/last/currency) + stock thresholds (min/ideal/max) editable; on-hand value; dashboard warehouse value; CSV value report |
| BOM / kits | ✅ | Sprint 6: BOM CRUD + versioning + CSV import + add/remove lines by hand (component search) + per-line availability; UI /boms; kits (a set ASSEMBLED from stock — building consumes the components, unlike a BOM which only checks availability): UI /kits with list, create (by hand or from a BOM's matched lines, unmatched reported), edit name/notes/lines, delete, per-line availability, buildable count per location (one stock query), atomic build from one location guarded on available (reserved excluded), deleted components block building; +4 core tests, +6 API kit tests |
| Attachments | ✅ | upload/list/download/delete (local FS storage); UI panel in the component editor (attach in both the new-component and edit windows). No text extraction or AI — the attach button only attaches the file. |
| Barcode/QR, reports, dashboard | ✅ | Sprint 8: QR labels + print, USB-scan to open, CSV reports (inventory/value/movements), dashboard KPIs + category chart. Webcam scan & xlsx/PDF = future |
| Notifications/alert engine | ✅ | Sprint 5: pure rules (core tests) + service (event-driven after movements/receipts/edits + batched periodic sweep; `resolvedAt` lifecycle separate from `isRead`, so acknowledged alerts aren't recreated); list/read endpoints; UI bell; API integration tests |
| Tests, E2E (Playwright), coverage, a11y, CI | ✅ | 90 core unit tests with an enforced coverage gate (`coverage.thresholds`: lines/statements/functions ≥80%, branches ≥70%; ~98% lines); 51 API integration tests on a real Postgres (inventory, purchasing, reorder, BOM, kits, physical inventory, alerts, search/paging, auth) run in CI; Playwright suite (6 tests: auth gate + authenticated journey, axe-core WCAG 2 A/AA) with a one-time global sign-in; CI also typechecks every package and runs a Windows packaging smoke build; tagged releases build only after CI passes. Not covered yet: desktop main-process code, most UI flows. See [`TESTING.md`](TESTING.md) and [`PERFORMANCE.md`](PERFORMANCE.md) |

See [`SPRINTS.md`](SPRINTS.md) for the build-out order.
