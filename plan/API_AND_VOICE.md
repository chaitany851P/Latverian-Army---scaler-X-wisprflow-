# API & Voice Extraction Pipeline (`apps/api` + `packages/shared`)

## 1. Voice-to-Commit Pipeline (Zero Blind DB Writes)

```mermaid
flowchart LR
    A["Mic Audio / Wispr Text"] --> B{"Audio < 0.5s or Empty?"}
    B -- Yes --> C["Ignore & Soft Re-Prompt"]
    B -- No --> D["Code-Mixed ASR (Sarvam / Groq)"]
    D --> E["Normalize Units & Numbers (pao=250g, dedh=1.5)"]
    E --> F["pg_trgm Top-15 SKUs + Top-10 Customers"]
    F --> G["Gemini Flash JSON + Zod Validation"]
    G --> H{"Ambiguous Entity?"}
    H -- Yes --> I["Highlight Candidate Chips + Ask"]
    H -- No --> J["Render Staged Draft Card"]
    J --> K["1-Tap or Voice Confirm -> Atomic DB Commit"]
```

### Mandatory Voice Rules
1. **No English Pivot:** Never run `Regional -> English Translation -> NLU`. Pass the code-mixed transcript + shop-specific SKU/customer candidates directly to Gemini Flash structured output.
2. **Draft First, Always:** `/api/v1/voice/parse` and `/api/v1/sandbox/parse` are **read-only**—they return a `TransactionDraft` (`packages/shared/src/contracts.ts`) and never touch `ledger_entries` or stock tables.
3. **Mid-Flow Corrections:** Passing `activeResult` alongside a new utterance (`"Nahi, 2 nahi 1 kilo"`) patches the staged draft in place (`CORRECTION` intent preserving items/customer) without creating a second bill.
4. **Noise & Timeout Resilience:** Rate-limited (`@fastify/rate-limit`), clips `< 0.5s` rejected client-side, fallback quick-tap catalog continues working when offline.

---

## 2. Parameterized Voice Q&A (*"Bol ke Poocho"*)

Never allow an LLM to generate raw SQL against financial tables. The parser selects an audited `queryId` + typed parameters:

| Intent `queryId` | Example Spoken Query | Server Action |
| :--- | :--- | :--- |
| `EOD_CASH_SUMMARY` | *"Aaj galla mein kitna cash hona chahiye?"* | Runs deterministic drawer cash + UPI sum query |
| `CUSTOMER_BALANCE` | *"Ramesh ka kitna baaki hai?"* | Sums `ledger_entries` for matched `customer_id` |
| `EXPIRY_AT_RISK` | *"Kaunsa saaman expire hone wala hai?"* | Lists packed batches (`<= 5d`) + stale loose bins |
| `DEAD_STOCK_CAPITAL` | *"Paisa kahan phansa hai?"* | Sums `(qty_remaining_base * cost_price_paise) / sell_unit_base_qty` for 30-day zero-sale SKUs |
| `COST_MARGIN_WHISPER` | *"Basmati kitne ka padta hai?"* | Returns `cost_price_paise` **visual-only** (`suppressTts: true`) |

---

## 3. REST API Contract (`/api/v1/*`)

Every endpoint scopes by authenticated `shopId` and validates request/response payloads using `@voicekhata/shared` Zod schemas.

| Method & Path | Purpose | Key Rules |
| :--- | :--- | :--- |
| `GET /healthz`, `GET /api/v1/health` | Liveness & DB readiness | Returns `HealthResponseSchema` (implemented; `503` if Postgres down) |
| `POST /api/v1/auth/login`, `GET /api/v1/shops`, `POST /api/v1/auth/logout` | Owner PIN auth & shop selector | `withSystemScope` verifies PIN (`scrypt`); issues shop-scoped Bearer token |
| `POST /api/v1/shops/onboarding` | Load store preset (`kirana`, `dairy`, etc.) | Seeds starter SKUs + `sku_code` + `product_aliases` + `loose_bins` idempotently |
| `GET /api/v1/bootstrap` | Sync active shop read-model to PWA cache | Returns active `products` + `customers` (balance & `riskTier`) |
| `POST /api/v1/sandbox/parse`, `POST /api/v1/voice/parse` | Audio/text -> `TransactionDraft` | Read-only; returns candidates if ambiguous; supports `activeResult` correction |
| `POST /api/v1/transactions/commit` | Commit `SALE` (incl. non-empty `CORRECTION`) or `PAYMENT` draft | Requires `idempotencyKey`; `withShopTx` + acyclic `FOR UPDATE` FEFO + `ledger_entries` |
| `POST /api/v1/invoices/:id/void` | Void or return items | Reads `stock_movements` to restore batches/bins; appends `VOID_REVERSAL` |
| `GET/POST /api/v1/expenses` | Log/list *Chhota Kharcha* & Owner Draw | Inserts `cash_expenses` (`CASH_EXPENSE` / `OWNER_DRAW`) with `idempotencyKey` |
| `GET /api/v1/khata`, `GET /api/v1/khata/:customerId`, `POST /api/v1/khata/customers` | Customer list, Risk & Ledger detail | Computes `GREEN / AMBER / RED` respecting `billing_cycle_day` |
| `GET /api/v1/inventory`, `POST /api/v1/inventory/purchase`, `POST /api/v1/inventory/loose-bins/:productId/empty`, `PATCH /api/v1/inventory/products/:productId/seasonal` | Stock read, bulk restock & bin hygiene | Converts `purchase_unit` -> `base_unit`; creates batch or resets loose bin |
| `POST /api/v1/query/ask` | *"Bol ke Poocho"* Voice Q&A | Executes parameterized template; flags `suppressTts: true` for sensitive stats |
| `GET /api/v1/copilot/daily`, `POST /api/v1/copilot/actions/:id/approve`, `POST /api/v1/copilot/eod/reconcile` | EOD tally, Morning Copilot & EOD close | Computes canonical drawer diff; writes `daily_cash_registers` & approved actions |
