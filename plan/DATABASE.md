# Shared PostgreSQL 16 Database Contract (`@voicekhata/db`)

Both the **Voice Module** (your module) and all **Non-Voice Features** (your teammate's features) share one immutable, multi-tenant **PostgreSQL 16 + Drizzle ORM** schema implemented in [`packages/db/src/schema.ts`](../packages/db/src/schema.ts) and versioned under [`packages/db/drizzle/`](../packages/db/drizzle/).

> **Do not fork or bypass this schema.** Every feature reads and mutates the exact 20 tables below through [`withShopTx`](../packages/db/src/index.ts) (or [`withSystemScope`](../packages/db/src/index.ts) strictly for owner login and worker shop iteration).

---

## 1. Non-Negotiable Data Invariants (Enforced in SQL + Drizzle)

1. **Strict Multi-Tenant Isolation & RLS (`shop_id` + Composite FKs):**
   * All 19 child tables carry `shop_id uuid NOT NULL` and composite `(shop_id, id)` foreign keys so cross-tenant spoofing fails at the database constraint layer (`23503`).
   * All 20 tables enable **`FORCE ROW LEVEL SECURITY`** (`0002_triggers_and_rls.sql`).
   * **Never** use raw `db.select()` or session-level `SET app.current_shop_id` on pooled connections. Always wrap shop requests in `withShopTx(db, shopId, async (tx) => ...)` (`SELECT set_config('app.current_shop_id', $1, true)` + `statement_timeout` / `lock_timeout`).
   * `shops` splits RLS into `FOR SELECT` (allowing `app.system_scope = 'system'` via `withSystemScope(db, ...)` strictly for owner login `owner_phone` and `pg-boss` active-shop enumeration) and strict self-scoped `FOR INSERT/UPDATE/DELETE` (`id = app.current_shop_id`). On `POST /api/v1/shops/onboarding`, derive a deterministic `shopId` UUID from `idempotencyKey` (or accept a client UUID) *before* calling `withShopTx` so retries hit the exact `idempotency_records` row instead of duplicating shops.
2. **Integer Money & Explicit Base-Unit Price Divisors:**
   * All money columns use `BIGINT` (`bigint({ mode: "number" })`) in **paise** (`₹12.50 = 1250`).
   * Stock uses integer base units (`g | ml | pcs`), while **both** `products.sell_price_paise` and `products.cost_price_paise` (plus batch `cost_price_paise`/`mrp_paise`) are priced per **`sell_unit_base_qty`** (`1000` for `kg`, `1` for `pack`/`pcs`/`bottle`).
   * **Line & Cost Formula (Avoids 1000x Loose-Item Bug):**
     ```ts
     const lineTotalPaise = Math.round((qtyBase * unitPricePaise) / product.sellUnitBaseQty);
     const costValuationPaise = Math.round((qtyBase * costPricePaise) / product.sellUnitBaseQty);
     ```
   * **GST Units:** Stored in basis points (`gst_rate_bps`: `500 = 5%`, `1800 = 18%`). Convert `gstRateBps / 100` when calling `splitMrpInclusiveTax()` from `@voicekhata/shared`.
3. **Append-Only Ledgers & Stock Journal (`Triggers`):**
   * Postgres `BEFORE UPDATE OR DELETE` triggers block edits/deletes on `ledger_entries` and `stock_movements`, and block `DELETE` or monetary/identity tampering on `invoices` (`42501`).
   * Undo mistakes with `VOID_REVERSAL` ledger entries + `VOID_RESTORE` stock movements.
   * **Exclusive-Arc Parties on `ledger_entries`:** Replaces untyped `party_id` with nullable `customer_id` / `supplier_id` + `CHECK` ensuring true FK integrity.
4. **Shop-Local Business Dates (`Asia/Kolkata`):**
   * `postgres:16-alpine` runs in UTC. Compute `business_date`, `entry_date`, `expense_date`, `purchase_date`, and `bill_date` in the shop's `timezone` (`Asia/Kolkata`) so midnight IST never splits a retail day.
5. **Unified Idempotency Gate (`idempotency_records`):**
   * All write mutations (`SALE`, `PAYMENT`, `EXPENSE`, `PURCHASE`, `VOID`, `RETURN`, `ONBOARDING`) acquire `(shop_id, idempotency_key)` first. Replay cached `response_body` when `request_hash` matches; return `422` if payload differs.
6. **Deadlock-Free FEFO Lock Order:**
   * Sort checkout line-item `product_id`s **ascending** before locking `inventory_batches` (`ORDER BY product_id ASC, expiry_date ASC NULLS LAST, received_at ASC, id ASC FOR UPDATE`) and `loose_bins` (`FOR UPDATE`), then update `daily_bill_sequences` afterward.

---

## 2. How Voice Module & Non-Voice Features Share This DB

| Shared Table(s) | Voice Module (Reads / Produces) | Teammate Features (Reads / Writes) | Shared Seam Rule |
| :--- | :--- | :--- | :--- |
| `products`, `product_aliases` | Reads `sku_code`, `canonical_name_normalized`, `alias_normalized` (`pg_trgm`) + `sell_price_paise` | Seeds on preset onboarding (`F1`), updates prices/stock/seasonal (`F5`) | Keep deterministic `sku_code` (`SKU_SUGAR`, etc.) synced with `@voicekhata/shared` |
| `customers`, `customer_aliases` | Reads `customer_code`, `display_name_normalized`, `alias_normalized` (`pg_trgm`) for disambiguation | Creates/edits customers, computes live balance + `riskTier` (`F3`) | Never drop `customer_aliases`; `text[]` cannot use `pg_trgm` GIN |
| `hold_carts` | Parks/updates active Hold-Carts (V1 primary store stays client Dexie `holdCarts`) | Optional server sync / cross-device restore | Do not overwrite active client Draft Card on mount |
| `invoices`, `invoice_items` | Stages read-only `TransactionDraft` -> user taps Confirm | Commits atomic `SALE` bills, sequential `bill_number`, voids (`F2`/`F3`) | `product_id` nullable when `is_adhoc = true` (`ADHOC_*` voice items) |
| `ledger_entries` | Stages `PAYMENT` (*jama*) or *udhaar* credit split | Commits `SALE_DEBIT`, `CASH_IN`, `UPI_IN`, `SUPPLIER_*`, `VOID_REVERSAL` (`F3`) | `udhaar_paise > 0` or `PAYMENT` requires non-null `customer_id` |
| `cash_expenses`, `daily_cash_registers` | Stages `EXPENSE` (`"200 rupaye chai kharcha"`) | Commits outflows, opens float, reconciles EOD drawer (`F4`/`F6`) | `OPENING_FLOAT` lives in `daily_cash_registers`, never `cash_expenses` |
| `purchase_receipts`, `inventory_batches`, `loose_bins`, `stock_movements` | Future `PURCHASE` voice intake drafts | Bulk `bori`/`peti` intake, FEFO batch deduct, loose bin rotation (`F5`) | Every batch/bin delta appends a row in `stock_movements` |
| `daily_copilot_actions`, `reminder_outbox` | Reads `QUERY` (*"Bol ke Poocho"*) templates (`suppressTts: true`) | `pg-boss` 07:00/21:30 crons + Morning Copilot approvals (`F6`) + V2 hooks | Never auto-mutate prices without `APPROVED` status |

---

## 3. Entity-Relationship Diagram

```mermaid
erDiagram
    SHOPS ||--o{ SUPPLIERS : owns
    SHOPS ||--o{ PRODUCTS : owns
    SHOPS ||--o{ CUSTOMERS : owns
    SHOPS ||--o{ PURCHASE_RECEIPTS : records
    SHOPS ||--o{ DAILY_BILL_SEQUENCES : sequences
    SHOPS ||--o{ INVOICES : issues
    SHOPS ||--o{ CASH_EXPENSES : logs
    SHOPS ||--o{ DAILY_CASH_REGISTERS : reconciles
    SHOPS ||--o{ HOLD_CARTS : parks
    SHOPS ||--o{ IDEMPOTENCY_RECORDS : deduplicates
    SHOPS ||--o{ DAILY_COPILOT_ACTIONS : schedules
    SHOPS ||--o{ REMINDER_OUTBOX : queues

    SUPPLIERS ||--o{ PRODUCTS : supplies
    SUPPLIERS ||--o{ PURCHASE_RECEIPTS : bills
    SUPPLIERS ||--o{ LEDGER_ENTRIES : settles

    PRODUCTS ||--o{ PRODUCT_ALIASES : matches
    PRODUCTS ||--o{ INVENTORY_BATCHES : stocks_packed
    PRODUCTS ||--o| LOOSE_BINS : stocks_loose
    PRODUCTS ||--o{ INVOICE_ITEMS : billed_in
    PRODUCTS ||--o{ STOCK_MOVEMENTS : tracks

    CUSTOMERS ||--o{ CUSTOMER_ALIASES : disambiguates
    CUSTOMERS ||--o{ INVOICES : buys
    CUSTOMERS ||--o{ LEDGER_ENTRIES : owes_or_pays
    CUSTOMERS ||--o{ HOLD_CARTS : attached_to
    CUSTOMERS ||--o{ REMINDER_OUTBOX : receives

    PURCHASE_RECEIPTS ||--o{ INVENTORY_BATCHES : creates
    PURCHASE_RECEIPTS ||--o{ STOCK_MOVEMENTS : logs_in
    PURCHASE_RECEIPTS ||--o{ LEDGER_ENTRIES : posts_payable

    INVOICES ||--o{ INVOICE_ITEMS : contains
    INVOICES ||--o{ STOCK_MOVEMENTS : deducts_or_restores
    INVOICES ||--o{ LEDGER_ENTRIES : posts_credit_or_reversal

    INVENTORY_BATCHES ||--o{ STOCK_MOVEMENTS : moves
    LOOSE_BINS ||--o{ STOCK_MOVEMENTS : rotates_or_moves
    INVOICE_ITEMS ||--o{ STOCK_MOVEMENTS : allocates
```

---

## 4. Schema Reference (All 20 Intact Tables in `packages/db/src/schema.ts`)

1. **`shops`:** Core store profile + additive settings (`id`, `name`, `preset_type`, `default_language`, `gst_mode`, `upi_vpa`, `opening_cash_paise`, `pin_hash`, `owner_phone`, `gstin`, `timezone` `DEFAULT 'Asia/Kolkata'`, `expiry_alert_days` `DEFAULT 5`, `is_onboarded`, `onboarded_at`, `created_at`, `updated_at`).
2. **`suppliers`:** Wholesalers/distributors (`id`, `shop_id`, `name`, `name_normalized`, `phone`, `gstin`, `lead_time_days`, `notes`, `is_active`). GIN `pg_trgm` on `name_normalized`.
3. **`products`:** Catalog SKUs (`sku_code`, `canonical_name`, `canonical_name_normalized`, `sku_type` `packed|loose`, `base_unit` `g|ml|pcs`, `sell_unit_name`, `sell_unit_base_qty`, `purchase_unit_name`, `conversion_factor_base`, `sell_price_paise`, `cost_price_paise`, `gst_rate_bps`, `is_mrp_inclusive`, `hsn_code`, `freshness_window_days`, `min_threshold_base`, `is_seasonal`, `seasonal_snoozed_until`, `is_frequent`, `is_active`). GIN `pg_trgm` on `canonical_name_normalized`.
4. **`product_aliases`:** Phonetic/Indic aliases (`product_id`, `alias_text`, `alias_normalized`, `language_code`) with dual GIN `pg_trgm` indexes on `alias_normalized` and `alias_text`.
5. **`customers`:** *Khata* accounts (`customer_code`, `display_name`, `display_name_normalized`, `phone`, `preferred_lang`, `credit_limit_paise`, `billing_cycle_day`, `whatsapp_opt_in`, `is_active`). Balance & `riskTier` are derived dynamically from `ledger_entries`.
6. **`customer_aliases`:** Normalized customer aliases (`customer_id`, `alias_text`, `alias_normalized`) with GIN `pg_trgm` for Top-10 voice disambiguation.
7. **`purchase_receipts`:** Bulk intake header (`supplier_id`, `idempotency_key`, `supplier_invoice_no`, `status`, `total_paise`, `cash_paid_paise`, `upi_paid_paise`, `credit_paise`, `purchase_date`, `source`).
8. **`inventory_batches`:** Packed FEFO stock (`product_id`, `purchase_receipt_id`, `batch_no`, `qty_initial_base`, `qty_remaining_base`, `cost_price_paise`, `mrp_paise`, `expiry_date` nullable, `status` `ACTIVE|DEPLETED|EXPIRED_WRITEOFF`). Partial FEFO index on active stock (`qty_remaining_base > 0 AND status = 'ACTIVE'`).
9. **`loose_bins`:** Loose SKU bin stock (`product_id` unique per shop, `qty_remaining_base`, `last_restocked_at`, `bin_last_emptied_at`). Partial freshness index (`qty_remaining_base > 0`).
10. **`daily_bill_sequences`:** Atomic daily counter (`PK (shop_id, bill_date)`, `last_seq`) for sequential `VK-YYMMDD-NNNN` bill numbers online.
11. **`invoices`:** Immutable financial bill headers (`customer_id` nullable for walk-ins, `bill_number`, `idempotency_key`, `status` `COMMITTED|PARTIALLY_RETURNED|VOIDED`, `gst_mode_snapshot`, `subtotal_paise`, `discount_paise`, `taxable_paise`, `tax_paise`, `cgst_paise`, `sgst_paise`, `total_paise`, `cash_paid_paise`, `upi_paid_paise`, `udhaar_paise`, `change_returned_paise`, `previous_balance_snapshot_paise`, `void_refund_cash_paise`, `void_refund_upi_paise`, `due_date`, `business_date`, `replaces_invoice_id`, `client_created_at`, `voided_at`, `void_business_date`, `void_reason`, `void_idempotency_key`). *(Full voids set `voided_at`, `void_business_date`, and any cash/UPI refund; partial returns settle via `RETURN_CREDIT` in `ledger_entries`.)*
12. **`invoice_items`:** Immutable line snapshots (`shop_id`, `invoice_id`, `line_no`, `product_id` nullable if `is_adhoc`, `price_unit_base_qty`, `qty_base`, `qty_returned_base`, `unit_price_paise`, `gst_rate_bps`, `taxable_paise`, `tax_paise`, `cgst_paise`, `sgst_paise`, `line_total_paise`).
13. **`stock_movements`:** Append-only journal (`product_id`, exclusive `batch_id | loose_bin_id`, `invoice_id`, `invoice_item_id`, `purchase_receipt_id`, `movement_type`, `qty_delta_base`, `unit_cost_paise_snapshot`). Drives multi-batch FEFO, exact return restores, and 7/30-day velocity.
14. **`ledger_entries`:** Append-only *khata* (`party_type`, exclusive `customer_id | supplier_id`, `invoice_id`, `purchase_receipt_id`, `reversed_entry_id`, `tx_idempotency_key`, `entry_seq`, `entry_type` `OPENING_BALANCE|SALE_DEBIT|CASH_IN|UPI_IN|RETURN_CREDIT|VOID_REVERSAL|SUPPLIER_PURCHASE|SUPPLIER_PAY`, `direction`, `payment_mode`, `amount_paise`, `due_date`, `entry_date`).
15. **`cash_expenses`:** Drawer outflows only (`idempotency_key`, `category` `CASH_EXPENSE|OWNER_DRAW`, `payment_mode`, `amount_paise`, `description`, `expense_date`, `status`).
16. **`daily_cash_registers`:** Daily Galla reconciliation (`shop_id`, `business_date`, `opening_float_paise`, `expected_cash_paise`, `actual_cash_paise`, `variance_paise` `GENERATED ALWAYS AS (actual_cash_paise - expected_cash_paise) STORED`, `upi_total_paise`, `status` `OPEN|CLOSED`).
17. **`hold_carts`:** Optional server backup for `HoldCartState` (`client_cart_key`, `slot_label`, `customer_id`, `raw_transcript`, `due_date`, `draft_json`, `status`, `version`).
18. **`idempotency_records`:** Deduplication ledger across all mutations (`idempotency_key`, `intent`, `request_hash`, `status`, `target_table`, `target_id`, `response_status`, `response_body`).
19. **`daily_copilot_actions`:** Idempotent cron briefings (`run_date`, `action_type`, `dedupe_key`, optional `product_id`/`batch_id`/`customer_id`, `payload`, `status`, `execution_result`).
20. **`reminder_outbox`:** V2 WhatsApp/SMS outbox hook (`customer_id`, `invoice_id`, `idempotency_key`, `channel`, `payload`, `status`, `scheduled_at`, partial `QUEUED` index for `SKIP LOCKED`).

---

## 5. Canonical EOD Cash Formula (Zero Double-Counting)

Compute per `(shop_id, business_date)` in the shop's `Asia/Kolkata` timezone:

```text
expected_drawer_cash =
    COALESCE(daily_cash_registers.opening_float_paise, shops.opening_cash_paise)
  + SUM(invoices.cash_paid_paise - invoices.change_returned_paise)
      WHERE business_date = $d
  + SUM(ledger_entries.amount_paise)
      WHERE entry_date = $d AND entry_type = 'CASH_IN' AND invoice_id IS NULL
  - SUM(cash_expenses.amount_paise)
      WHERE expense_date = $d AND payment_mode = 'CASH' AND status = 'COMMITTED'
  - SUM(purchase_receipts.cash_paid_paise)
      WHERE purchase_date = $d AND status = 'COMMITTED'
  - SUM(ledger_entries.amount_paise)
      WHERE entry_date = $d AND entry_type = 'SUPPLIER_PAY' AND payment_mode = 'CASH' AND purchase_receipt_id IS NULL
  - SUM(invoices.void_refund_cash_paise)
      WHERE void_business_date = $d AND status = 'VOIDED'
```

*(Note: All sales committed on `$d` include their cash tender in the positive term even if voided later, and full void cash refunds subtract cleanly on `void_business_date = $d` so neither same-day nor next-day voids double-subtract or misalign drawer days. Customer checkout cash sits on `invoices`; `invoice_id IS NULL` prevents double-counting in `ledger_entries`. Same for `purchase_receipt_id IS NULL` on cash supplier settlements.)*

---

## 6. Migration & Local/Docker Workflow

1. **Existing Initial Migrations (Committed in `packages/db/drizzle/`):**
   * `0000_extensions.sql` — `CREATE EXTENSION IF NOT EXISTS pg_trgm;`
   * `0001_shared_schema.sql` — All 20 tables, composite FKs, constraints, GIN/partial indexes, RLS policies.
   * `0002_triggers_and_rls.sql` — Append-only triggers, invoice immutability guard, `updated_at` triggers, and `FORCE ROW LEVEL SECURITY`.
2. **Container Boot:** Both `docker-compose.yml` and `docker-compose.prod.yml` run a one-shot `migrate` service (`node packages/db/dist/migrate.js`) gated by `db` health before `api` and `worker` start.
3. **Adding Future Changes (V2 Only):**
   ```bash
   # Edit packages/db/src/schema.ts, then:
   npm run db:generate
   npm run db:migrate     # runs build + applies migrations against DATABASE_URL
   ```
   * **Test Teardown Rule:** Because triggers block `DELETE` on `ledger_entries`, `stock_movements`, and `invoices`, reset test fixtures with transaction rollbacks or `TRUNCATE ... CASCADE`.
