---
name: voicekhata-contracts-and-seams
description: Governs zero-drift contracts between VoiceKhata's Voice Module (owner) and Non-Voice Features (teammate) across packages/shared, Fastify modules, and CounterBench.
---

# VoiceKhata Contracts, Ownership & Integration Seams

## 1. Two-Developer File Boundaries
- **Voice Module Owner Files (Do Not Break or Rewrite):**
  - `packages/shared/src/indic.ts`, `matcher.ts`, `catalog-seed.ts`
  - `apps/api/src/modules/voice/*`
  - `apps/web/src/lib/speech.ts`, `bill.ts`, `upi-qr.ts`
  - `apps/web/src/messages/translations.ts`
- **Teammate Non-Voice Feature Files:**
  - `packages/db/` (uses frozen schema), `apps/api/src/modules/{auth,shops,transactions,khata,inventory,copilot,query}/`
  - `apps/api/src/worker.ts`
  - `apps/web/src/features/{shell,auth,onboarding,sync,counter-extensions,khata,inventory,copilot,query}/`
  - `apps/web/src/lib/store-cache-db.ts`, `apps/web/src/lib/api-client.ts`, `apps/web/src/messages/feature-translations.ts`
- **Frozen Bridge Files:** Only extend `apps/web/src/features/playground/counter-bench.tsx`, `bill-preview-dialog.tsx`, and `apps/api/src/app.ts` via additive optional props/plugins. Standalone `<CounterBench />` without props and `GET/POST` sandbox tests must always pass.

## 2. Zero-Drift `@voicekhata/shared` Rule
1. Define all new REST request/response Zod schemas in `packages/shared/src/contracts.ts` (keep existing `SandboxParseRequestSchema`, `TransactionDraftSchema`, `SandboxParseResultSnapshotSchema` backward-compatible).
2. Run `npm run build:libs` before typechecking or starting dev servers (`apps/api` and `apps/web` import `@voicekhata/shared` from `dist/`).
3. Enforce strict `tsconfig.base.json` flags (`exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`).

## 3. Critical Voice <-> DB Handoff Rules
- **SKU & Customer Resolution:** Voice sandbox produces string codes (`SKU_SUGAR`, `CUST_RAMESH_GALI3`, or `ADHOC_<NAME>`). Server write endpoints resolve items in order: `products.id` (UUID) -> `products.sku_code` -> explicit `isAdhoc: true` (`product_id = NULL` + snapshots). Never pass unvalidated `SKU_*` into UUID columns.
- **Intent Routing Before Write:**
  - Never send `"EXPENSE"`, `"PURCHASE"`, or `"QUERY"` drafts to `POST /api/v1/transactions/commit`. Route them to `/api/v1/expenses`, `/api/v1/inventory/purchase`, and `/api/v1/query/ask`.
  - When a bill has `intent: "CORRECTION"` and `items.length > 0`, preserve `underlyingIntent` (`SALE` vs `PAYMENT`) or normalize non-empty corrected sales cleanly on commit.
- **Ambiguity & Udhaar Gate:** Reject commit (`400`/`422`) if `ambiguousFields.length > 0` or if `paymentSplit.udhaarPaise > 0` without a resolved `customerId`.
- **Dexie Queue Isolation:** Keep `"voicekhata_offline"` (`apps/web/src/lib/offline-db.ts`) for `pendingDrafts` + `holdCarts` (additive `version(4)` `shopId` & sync metadata only). Put read caches and non-sale outboxes in `"voicekhata_store_cache"`, serialize replay with `navigator.locks`, and stop auto-retry on `400/409/422` (`needs_attention`).
