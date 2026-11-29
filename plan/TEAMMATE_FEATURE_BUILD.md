# Teammate Feature Build Guide (Non-Voice Features on Shared DB)

**Audience:** Single teammate building all **non-voice features** (`F1` Onboarding/Auth, `F2` Atomic Checkout & Sync, `F3` *Khata* Ledger & Risk, `F4` *Galla* Cash & EOD, `F5` Inventory FEFO/Bins/Restock, `F6` Parameterized Q&A & Daily Copilot) while the **Voice Module Owner** continues working on speech recognition, Indic transliteration, matcher/Gemini extraction, and Draft Card voice edits.

Both developers share **one intact PostgreSQL 16 schema** ([`DATABASE.md`](./DATABASE.md)) and project-scoped AI guardrails in [`.agents/skills/`](../.agents/skills/).

---

## 1. Two-Developer File & Branch Ownership (Zero Merge Collisions)

### Owned by Voice Module Developer (DO NOT Rewrite)
* `packages/shared/src/indic.ts`, `matcher.ts`, `catalog-seed.ts`
* `apps/api/src/modules/voice/*`
* `apps/web/src/lib/speech.ts`, `bill.ts`, `upi-qr.ts`
* `apps/web/src/messages/translations.ts`

### Owned by You (All Non-Voice Features)
* `apps/api/src/modules/{auth,shops,transactions,khata,inventory,copilot,query}/`
* `apps/api/src/worker.ts` (`pg-boss` 07:00 Morning & 21:30 EOD crons)
* `apps/web/src/features/{shell,auth,onboarding,sync,counter-extensions,khata,inventory,copilot,query}/`
* `apps/web/src/lib/store-cache-db.ts` (your dedicated Dexie `"voicekhata_store_cache"` DB)
* `apps/web/src/lib/api-client.ts` (typed fetch wrapper + `Idempotency-Key` header)
* `apps/web/src/messages/feature-translations.ts` (keep separate from `translations.ts`!)

### Shared Frozen Bridge Files (One-Time Additive Prep Before Parallel Coding)
1. **`packages/db/`**: Schema is **already complete and migrated** (20 tables). Always use `withShopTx(db, shopId, fn)` (`packages/db/src/index.ts`).
2. **`apps/api/src/app.ts`**: Refactor route registration into Fastify plugins (`app.register(...)` per `modules/*` folder) once so your endpoints never collide with voice routes.
3. **`apps/web/src/features/playground/counter-bench.tsx` & `bill-preview-dialog.tsx`**: Extend with **strictly optional** `CounterBenchProps` (`mode?: "standalone" | "embedded"`, `shopContext?`, `locale?`, `onLocaleChange?`, `onOfflineQueueChanged?`, `onCommitBill?`, `slots?: { quickTapCatalog?, customerRiskBanner?, queryResultCard?, expenseConfirmCard?, commitActionButton? }`) so standalone `<CounterBench />` continues passing all existing voice/E2E tests.
4. **`apps/web/src/lib/offline-db.ts`**: Only add one additive Dexie `version(4)` adding optional `shopId`, `syncStatus`, `attemptCount`, `lastError`, `serverInvoiceId`, `syncedAt`, `resolvedCustomerId` onto `OfflinePendingDraft` (and key `holdCarts` by `workspace:${shopId}`). Put all new offline caches (`cachedProducts`, `cachedCustomers`, `cachedKhataEntries`, `pendingNonSaleMutations`) inside your separate `store-cache-db.ts`.

---

## 2. Pre-Code Contract Lock (`packages/shared/src/contracts.ts`)

Per [`WORKFLOW.md`](./WORKFLOW.md), add Zod DTOs to `packages/shared/src/contracts.ts` **first**, then run `npm run build:libs` before coding API or Web consumers. Never alter existing `TransactionDraftSchema` or `SandboxParseResultSnapshotSchema` fields.

### Critical Integration Rules (Voice -> Backend -> DB)
1. **SKU & Customer Code Resolution:** Voice sandbox emits `"SKU_SUGAR"`, `"CUST_RAMESH_GALI3"`, or `"ADHOC_..."`. On commit, resolve items cleanly in order:
   * Match `products.id` (UUID) within `shop_id` -> else match `products.sku_code` within `shop_id` -> else if `skuId.startsWith("ADHOC_")`, insert `invoice_items` with `product_id = NULL`, `is_adhoc = true`, and snapshots (skip stock deduction).
   * **Price Formula:** `lineTotalPaise = Math.round((qtyBase * unitPricePaise) / product.sellUnitBaseQty)` — never multiply gram `qtyBase` directly by per-kg `sellPricePaise`.
2. **Correct Intent Routing:**
   * Route `"SALE"` and corrected active bills (`intent === "CORRECTION"` with `items.length > 0`) + `"PAYMENT"` *jama* settlements to `POST /api/v1/transactions/commit`.
   * Route `"EXPENSE"` drafts to `POST /api/v1/expenses`.
   * Route `"PURCHASE"` drafts to `POST /api/v1/inventory/purchase`.
   * Route `"QUERY"` (*"Bol ke Poocho"*) to `POST /api/v1/query/ask`.
3. **Udhaar & Change Gates:** Reject commit (`400`/`422`) when `ambiguousFields.length > 0` or when `paymentSplit.udhaarPaise > 0` without a resolved `customerId`. If `cashPaid + upiPaid > totalPaise`, enforce `udhaarPaise === 0` and record exact `changeReturnedPaise` so EOD cash is never overstated.
4. **GST Normalization:** Convert `products.gstRateBps / 100` (`500 -> 5`) before passing to `splitMrpInclusiveTax()`, and split `cgstPaise + sgstPaise === taxPaise` cleanly.

---

## 3. Build Order (3 Vertical Slices)

### Slice 1 — Core Auth, Onboarding, Atomic Checkout, Offline Sync & *Khata*
* **Auth & Store Onboarding (`F1`):**
  * `POST /api/v1/auth/login` (`ownerPhone` + 4-digit PIN verified via Node `crypto.scrypt` using `withSystemScope`, returning signed Bearer token so cross-origin `3000 -> 4000` dev works without cookie issues), `GET /api/v1/shops`, `POST /api/v1/auth/logout`.
  * `POST /api/v1/shops/onboarding`: Derive a deterministic `shopId` UUID from `idempotencyKey` (or accept a client UUID) *before* entering `withShopTx` so retries hit the same `idempotency_records` row instead of duplicating shops. Seeds chosen preset (`kirana | dairy | produce | stationery | general | mini_supermarket`) into `products` (with `sku_code`, `sell_unit_base_qty`, `gst_rate_bps`) + `product_aliases` (using `transliterateIndicToLatin()` from `@voicekhata/shared` for `alias_normalized`) + empty `loose_bins` rows.
  * **Important UI/CI Rule:** In `AuthGateScreen`, keep a 1-click `"Continue in Local Sandbox"` entry or non-blocking default on `/` so [`tests/e2e/health.spec.ts`](../tests/e2e/health.spec.ts) (`VoiceKhata`, `Draft Card`, `Generate Bill`) stays green in CI.
* **Bootstrap Read-Model Cache (`GET /api/v1/bootstrap`):**
  * Returns active `products` (with aliases, `sellUnitBaseQty`, `sellPricePaise`, `gstRateBps`, `isFrequent`) and `customers` (with derived balance & `riskTier`) so the PWA works offline against real shop data via `store-cache-db.ts`.
* **Atomic Checkout Commit (`POST /api/v1/transactions/commit`):**
  * Acquire `idempotency_records (shop_id, idempotency_key)` first.
  * For `SALE`: sort `product_id`s ascending -> `SELECT ... FOR UPDATE` on active `inventory_batches` (`expiry_date ASC NULLS LAST, received_at ASC, id ASC`) & `loose_bins` -> deduct FEFO & append `stock_movements` (`SALE_OUT`) -> increment `daily_bill_sequences` -> insert `invoices` (`bill_number = VK-YYMMDD-NNNN` or offline ref mapped cleanly) + `invoice_items` -> if `udhaarPaise > 0`, insert `ledger_entries` (`SALE_DEBIT`, `due_date`).
  * For `PAYMENT`: require `customerId`; insert `ledger_entries` (`CASH_IN` or `UPI_IN`, `invoice_id = NULL`, `tx_idempotency_key = idempotencyKey`).
* **Offline Sync Engine (`features/sync/`):**
  * FIFO drain of `pendingDrafts` (`offline-db.ts` v4) + `pendingNonSaleMutations` (`store-cache-db.ts`), serialized with `navigator.locks.request("voicekhata_sync", ...)`.
  * Send `Idempotency-Key` header + body without ever minting a new key on retry. Stop auto-retrying `400`/`409`/`422` and mark `"needs_attention"` with actionable error text in `OfflineSyncDrawer`.
* ***Khata* Tab & Traffic Light Risk (`F3`):**
  * `GET /api/v1/khata`, `GET /api/v1/khata/:customerId`, `POST /api/v1/khata/customers`.
  * Compute balance (`SUM(DEBIT - CREDIT)`) and FIFO oldest unpaid due date (excluding voided `SALE_DEBIT`s and their `VOID_REVERSAL` credits).
  * **Behavioral Risk (`billing_cycle_day`):** Monthly-cycle customers who settled last cycle on schedule stay `GREEN` or `AMBER`; mark `RED` when overdue past cycle/due date or over limit chronically.
  * Drawer UI: Statement (last 10+ entries), `Record Payment (Cash/UPI + QR)`, native `tel:` call & `sms:?body=` reminder in `customer.preferred_lang`.

### Slice 2 — Void / Returns, *Galla* Expenses, EOD Closing & Inventory Engine
* **Void & Partial Return (`POST /api/v1/invoices/:id/void`):**
  * Reads `stock_movements` for that invoice's `SALE_OUT` rows to restore exact `inventory_batches.qty_remaining_base` (flipping `status` back to `'ACTIVE'` only when `status = 'DEPLETED'` — never auto-reactivating `'EXPIRED_WRITEOFF'`) and `loose_bins`, logs `VOID_RESTORE` (or `RETURN_RESTORE`), posts `VOID_REVERSAL` (or `RETURN_CREDIT` for partial customer returns) in `ledger_entries` (`reversed_entry_id` unique), and for full `VOIDED` bills sets `voided_at`, `void_business_date`, `void_refund_cash_paise`, and `void_refund_upi_paise` on `invoices`.
* ***Galla* Expenses & EOD Closing (`F4`):**
  * `GET /api/v1/expenses`, `POST /api/v1/expenses` (`CASH_EXPENSE | OWNER_DRAW`, wired into `slots.expenseConfirmCard` when Voice parses `EXPENSE`).
  * `POST /api/v1/copilot/eod/reconcile`: Computes exact `expected_cash_paise` via the double-count-free formula in [`DATABASE.md`](./DATABASE.md#5-canonical-eod-cash-formula-zero-double-counting) and stores `actual_cash_paise` in `daily_cash_registers` (`variance_paise` is generated automatically).
* **Inventory FEFO, Loose Bin-Age, Dead Stock & Bulk Purchase (`F5`):**
  * `GET /api/v1/inventory` returns:
    1. **Packed FEFO batches** (`<= shop.expiry_alert_days` flagged `CRITICAL_5D`, expired flagged `EXPIRED`).
    2. **Loose bins** (`NOW() - bin_last_emptied_at > freshness_window_days` flagged stale).
    3. **Low stock & reorder:** If shop has `>= 14` days of `stock_movements` (`SALE_OUT`), compute `(weighted 7d/30d daily velocity * supplier.lead_time_days) + safety_buffer`; during first 14 days fall back to `products.min_threshold_base`.
    4. **Dead stock:** SKUs with positive stock and `0` `SALE_OUT` in 30 days (skip if `is_seasonal = true` and snoozed), computing capital using `(qtyBase * costPricePaise) / sellUnitBaseQty`.
  * `POST /api/v1/inventory/purchase`: Bulk `bori`/`peti` restock via `purchase_receipts` (`conversion_factor_base * qtyPurchaseUnits`), creating `inventory_batches` or incrementing `loose_bins` (optionally resetting `bin_last_emptied_at`), posting `PURCHASE_IN` + supplier ledger entries (`SUPPLIER_PURCHASE` + `SUPPLIER_PAY` if `cash + upi > 0`).
  * `POST /api/v1/inventory/loose-bins/:productId/empty`: Updates `bin_last_emptied_at = now()` and appends `BIN_ROTATION` (`qty_delta_base = 0`) in `stock_movements`.
  * `PATCH /api/v1/inventory/products/:productId/seasonal`: Toggles `is_seasonal` / `seasonal_snoozed_until`.

### Slice 3 — Parameterized Voice Q&A, `pg-boss` Workers & Morning Copilot
* **Parameterized Voice Q&A (`POST /api/v1/query/ask`):**
  * Accepts typed `{ queryId, params }` (`EOD_CASH_SUMMARY`, `CUSTOMER_BALANCE`, `EXPIRY_AT_RISK`, `DEAD_STOCK_CAPITAL`, `COST_MARGIN_WHISPER`) and executes audited Drizzle queries inside `withShopTx` (**never** LLM-generated SQL).
  * Enforce `suppressTts: true` unconditionally on `COST_MARGIN_WHISPER`, `EOD_CASH_SUMMARY`, `DEAD_STOCK_CAPITAL`, and `RED` customer balances; render behind the UI **Privacy Veil** toggle.
* **Background Jobs (`apps/api/src/worker.ts`):**
  * Register repeatable `pg-boss` queues:
    * `07:00 IST` (`30 1 * * *` UTC or timezone-aware cron): Uses `withSystemScope` to list onboarded shops, then calls `withShopTx` per shop to upsert idempotent `daily_copilot_actions` (`EXPIRY_CLEARANCE`, `PRICE_ADVISORY`, `RESTOCK_PO`, `OVERDUE_UDHAAR` using `(shop_id, run_date, action_type, dedupe_key)`).
    * `21:30 IST`: Prepares EOD summary snapshot / opens next business date `daily_cash_registers` row.
* **Morning Copilot UI (`F6`):**
  * `GET /api/v1/copilot/daily` & `POST /api/v1/copilot/actions/:id/approve` (`{ decision: "APPROVED" | "DISMISSED", overridePayload? }`).
  * Only human approval mutates `products.sell_price_paise` or creates clearance/PO actions.

---

## 4. UI & Quality Rules Checklist

* **Counter Aesthetics:** Keep crisp light slate/emerald palette (`#f8fafc` / `#ffffff` / `#059669`), `16px+` text, `min-h-[48px]` touch targets, `tabular-nums` on every ₹/qty cell, `step="0.01"` on rupee inputs, `lucide-react` icons (no emoji icons, no indigo/violet).
* **Mandatory Verification Gate Before PR (`integration` / `main`):**
  1. `npm run lint` (`eslint .`)
  2. `npm run typecheck` (rebuilds libs + checks all 4 workspaces)
  3. `npm test` — include unit & API tests for idempotency replay (`422` on hash mismatch, cached `200` on exact retry), concurrent FEFO stock locks (`409` on insufficient stock, zero negative qty), cross-tenant `404`/`422` isolation under `withShopTx`, void reversals, and EOD drawer cash accuracy (`change_returned_paise`, `CASH_IN WHERE invoice_id IS NULL`, walk-in cash purchase).
  4. `npm run build` (`tsc` + `next build`)
  5. Playwright mobile (`390px`) & desktop (`1280px`) check verifying standalone `<CounterBench />` and 4-tab `VoiceKhataShell` with zero console errors.
