# Physical inventory (inventario fisico)

Page: **Inventario** → `/inventory-counts`. API: `/api/inventory/counts`.

## User flow

1. **Nuovo inventario** — choose the warehouse and the area to count: the whole
   warehouse or one main location together with its slots. Optional note.
   The session gets a code `INV-YYYYMMDD-NNN` and one line for every stock
   level in that area (soft-deleted components excluded). The quantity at that
   moment is saved as *Attesi* (expected).
2. **Count** — type the counted quantity in *Contati*. The value is saved when
   the field loses focus or on Enter (Enter also jumps to the next line, so a
   whole shelf can be counted from the keyboard); Escape reverts; emptying the
   field marks the line as not counted again.
   - *Vai al codice*: scan or type an internal code (or a location code) to jump
     to that line.
   - Filters *Solo non contati* / *Solo differenze*; the progress bar shows
     "Contati X di Y".
   - *Aggiungi componente trovato*: a component physically present but not in
     the list (expected = current stock there, normally 0). If the line already
     exists its count is updated.
   - Stock can keep moving during the count. *Giacenza ora* shows the live
     quantity (amber when it changed since the snapshot) and *Differenza* is
     always counted − current, i.e. exactly what applying will write.
3. **Applica differenze** (warehouse manager / admin) — a confirmation lists the
   lines that will change and the net delta. In ONE transaction every counted
   line gets an `ADJUSTMENT` movement (reason `Inventario <code>`, reference
   `<code>`) bringing the stock to the counted value; lines with no difference
   get no movement; **uncounted lines are left untouched**. Stock alerts are
   re-evaluated afterwards. The session becomes *Applicato* and read-only; the
   *Rettifica* column shows the delta actually written.
   - If a counted quantity is lower than what is **reserved** at that location,
     nothing is applied and the message names the line: release the reservation
     (or fix the count) and apply again.
   - If a component was deleted during the count, clear its count or restore it.
4. **Annulla inventario** (warehouse manager / admin) — closes an open session
   without touching stock.

## Permissions

| Action | Roles | Warehouse access |
|---|---|---|
| List / view | any signed-in user | — |
| Create, enter counts, add found items | WAREHOUSE_MANAGER, TECHNICIAN (+ SUPER_ADMIN) | write access to the session's warehouse |
| Apply, cancel | WAREHOUSE_MANAGER (+ SUPER_ADMIN) | write access |

## API

| Method | Path | Body |
|---|---|---|
| GET | `/inventory/counts?status=&warehouseId=` | — (latest 200, with line/counted/difference counts) |
| GET | `/inventory/counts/:id` | — (lines with expected, counted, current, reserved, difference, applied) |
| POST | `/inventory/counts` | `{ warehouseId, rootLocationId?, note? }` |
| PATCH | `/inventory/counts/:id/lines` | `{ lines: [{ lineId, counted: number \| null }] }` (OPEN only) |
| POST | `/inventory/counts/:id/lines` | `{ componentId, locationId, counted }` (found item, OPEN only) |
| POST | `/inventory/counts/:id/apply` | — → `{ adjusted, unchanged, uncounted, netDelta, message }` |
| POST | `/inventory/counts/:id/cancel` | — |

## Implementation notes

- Models `StockCount` / `StockCountLine` (enum `StockCountStatus`), in the
  baseline migration `0_init` and `schema.prisma`.
- Apply locks the session row (`FOR UPDATE`) so concurrent applies can't both
  run, and locks each `StockLevel` row before computing the delta, which then
  goes through `InventoryService.applyMovement` (same guards as manual
  adjustments: available-stock check, active component).
- Tests: `apps/api/test/counts.test.ts` (snapshot/scope, counts and clearing,
  apply during movements, uncounted untouched, reserved conflict rolls back,
  found items, locked after apply, concurrent applies, cancel).
