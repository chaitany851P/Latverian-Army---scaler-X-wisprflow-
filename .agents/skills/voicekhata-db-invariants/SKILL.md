---
name: voicekhata-db-invariants
description: Enforces VoiceKhata PostgreSQL 16 + Drizzle ORM invariants, tenant isolation, integer money/UoM math, append-only ledger rules, FEFO locking, and migration hygiene.
---

# VoiceKhata Shared Database Invariants

Always apply these rules when reading, querying, or migrating `@voicekhata/db` (`packages/db/`).

## 1. Multi-Tenant & RLS Access Rules
- **Tenant Column Everywhere:** Every child business table (including `invoice_items` and `stock_movements`) carries `shop_id` with composite foreign keys `(shop_id, <fk>)`. Never use raw single-column cross-table FKs that bypass tenant checks.
- **Mandatory Transaction Helpers:** Always run shop queries inside `withShopTx(db, shopId, fn)` (`packages/db/src/index.ts`), which sets transaction-local `set_config('app.current_shop_id', shopId, true)`, `statement_timeout`, and `lock_timeout`. Never set session-level `SET app.current_shop_id` on pooled `pg.Pool` connections.
- **System Lookup & Onboarding:** Use `withSystemScope(db, fn)` strictly for owner login reads (`owner_phone`) and `worker.ts` active-shop enumeration, then switch immediately to `withShopTx(db, shop.id, fn)`. On `POST /api/v1/shops/onboarding`, derive a deterministic `shopId` UUID from `idempotencyKey` (or accept client UUID) *before* calling `withShopTx` so retries hit the exact `idempotency_records` row.
- **Browser Isolation:** Never import `@voicekhata/db` into `apps/web` or `packages/shared`.

## 2. Financial, Tax, and Unit Math (No Floats)
- **Integer Paise (`BIGINT { mode: "number" }`):** All currency amounts are integer paise (`₹12.50 -> 1250`). Never store floats or rupees.
- **Integer Base Units + Explicit Price Divisor:** Stock is stored in `g | ml | pcs`, while **both** `products.sell_price_paise` and `products.cost_price_paise` (and batch `cost_price_paise`/`mrp_paise`) are priced per `sell_unit_base_qty` (`1000` for `kg`, `1` for `pack`/`pcs`/`bottle`). Compute line totals and cost valuation as `Math.round((qtyBase * pricePaise) / sellUnitBaseQty)`. Never multiply raw `qtyBase` by per-kg prices directly on loose items.
- **GST in Basis Points (`gst_rate_bps`):** DB stores GST in basis points (`5% = 500`, `18% = 1800`). Convert `gstRateBps / 100` when calling `splitMrpInclusiveTax()` from `@voicekhata/shared`.
- **Change & Split Check:** Bills with `udhaar_paise > 0` require `customer_id NOT NULL`, `change_returned_paise = 0`, and `cash_paid_paise + upi_paid_paise + udhaar_paise = total_paise`. Over-tendered cash (`change_returned_paise > 0`) is permitted only when `udhaar_paise = 0` (`cash + upi - change = total`).

## 3. Immutable Ledger, Stock Journal & EOD Drawer Math
- **Append-Only Enforcement:** Postgres triggers block `UPDATE` and `DELETE` on `ledger_entries` and `stock_movements` and block monetary/identity edits on committed `invoices`. Void via `POST /api/v1/invoices/:id/void` (`VOID_REVERSAL` + `VOID_RESTORE`), never `DELETE`.
- **Exclusive-Arc Parties:** `ledger_entries` enforces `party_type` parity between nullable `customer_id` and `supplier_id`. Never reintroduce an untyped polymorphic `party_id`.
- **EOD Cash Formula (Zero Double-Counting, `Asia/Kolkata` shop-local `DATE`):**
  - `expected_cash = opening_float + SUM(invoices.cash_paid_paise - invoices.change_returned_paise WHERE business_date = $d) + SUM(ledger CASH_IN WHERE entry_date = $d AND invoice_id IS NULL) - SUM(cash_expenses WHERE expense_date = $d AND payment_mode = 'CASH' AND status = 'COMMITTED') - SUM(purchase_receipts.cash_paid_paise WHERE purchase_date = $d AND status = 'COMMITTED') - SUM(ledger SUPPLIER_PAY WHERE entry_date = $d AND payment_mode = 'CASH' AND purchase_receipt_id IS NULL) - SUM(invoices.void_refund_cash_paise WHERE void_business_date = $d AND status = 'VOIDED')`.
- **Test Teardown Gotcha:** Because `BEFORE DELETE` triggers protect `ledger_entries`, `stock_movements`, and `invoices`, integration tests must clean fixtures with `TRUNCATE ... CASCADE` or rolled-back transactions, not `DELETE`.

## 4. Concurrency Locking & Migrations
- **Idempotency Gate:** All write routes (`SALE`, `PAYMENT`, `EXPENSE`, `PURCHASE`, `VOID`, `RETURN`, `ONBOARDING`) acquire `idempotency_records (shop_id, idempotency_key)` first. Replay cached responses when `request_hash` matches; return `422` if `request_hash` differs.
- **Acyclic FEFO Lock Order:** Sort line-item `product_id`s ascending before locking `inventory_batches` (`expiry_date ASC NULLS LAST, received_at ASC, id ASC FOR UPDATE`) or `loose_bins` (`FOR UPDATE`), and lock `daily_bill_sequences` afterward to prevent deadlocks.
- **Schema Evolution:** Edit `packages/db/src/schema.ts`, run `npm run db:generate` cleanly, and commit sequential files inside `packages/db/drizzle/`. Never modify committed migrations.
