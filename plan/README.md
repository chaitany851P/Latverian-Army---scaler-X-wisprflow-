# VoiceKhata — Team Plan & Architecture Index

Reference documentation for building, testing, and shipping **VoiceKhata** across the **Voice Module** (owner) and **Non-Voice Features** (teammate), backed by one shared PostgreSQL 16 schema.

## Documents in This Folder

| File | Audience | Contents |
| :--- | :--- | :--- |
| [**`TEAMMATE_FEATURE_BUILD.md`**](./TEAMMATE_FEATURE_BUILD.md) | **Teammate (Non-Voice)** | Exact 3-slice feature build manual, module boundaries, Frozen `CounterBench` slots, missing REST contracts, and QA checklist |
| [**`DATABASE.md`**](./DATABASE.md) | **Both Developers** | Shared PostgreSQL 16 + Drizzle ORM schema (all 20 tables), RLS `withShopTx`, composite FKs, UoM math, FEFO locking, EOD cash formula, and migrations |
| [`API_AND_VOICE.md`](./API_AND_VOICE.md) | Voice + Backend + Web | Code-mixed ASR -> `pg_trgm` -> Gemini Draft pipeline, parameterized Q&A (`queryId`), REST API contracts |
| [`FEATURES.md`](./FEATURES.md) | Product + Full Stack | MVP vs. V2 scope cutline (`F1`–`F6`), 6 store presets, dual expiry, deferred WhatsApp scope |
| [`UI_UX.md`](./UI_UX.md) | Frontend / Design | Counter-first 4-tab PWA UX, hold carts, Draft Cards, privacy masking, offline `Dexie.js` states |
| [`WORKFLOW.md`](./WORKFLOW.md) | All Developers | Git branching, merge gates, local/Docker setup, contract-sync rules, Definition of Done |

## Project-Scoped AI Skills (`.agents/skills/`)
* [`voicekhata-db-invariants`](../.agents/skills/voicekhata-db-invariants/SKILL.md) — Tenant isolation (`withShopTx`), integer paise/UoM math, append-only ledger & FEFO lock ordering.
* [`voicekhata-contracts-and-seams`](../.agents/skills/voicekhata-contracts-and-seams/SKILL.md) — Shared Zod contracts, file ownership boundaries, Dexie queue isolation.
* [`voicekhata-teammate-scope`](../.agents/skills/voicekhata-teammate-scope/SKILL.md) — Parameterized Voice Q&A, audio privacy (`suppressTts`), `billing_cycle_day` risk, cold-start reorder & Copilot rules.

## Team Ownership & Branch Flow
* **Voice Module Owner:** `packages/shared/src/{indic,matcher,catalog-seed}.ts`, `apps/api/src/modules/voice/*`, `apps/web/src/lib/{speech,bill,upi-qr}.ts`, `apps/web/src/messages/translations.ts`, `counter-bench.tsx` core.
* **Teammate (Non-Voice Features):** `apps/api/src/modules/{auth,shops,transactions,khata,inventory,copilot,query}/`, `apps/api/src/worker.ts`, `apps/web/src/features/{shell,auth,onboarding,sync,counter-extensions,khata,inventory,copilot,query}/`, `store-cache-db.ts`, `feature-translations.ts`.
* **Shared Frozen Layer:** [`packages/db/`](../packages/db/) (20 intact tables + migrations) and [`packages/shared/src/contracts.ts`](../packages/shared/src/contracts.ts) (`npm run build:libs`).
* **Branches:** `feature/backend` / `feature/frontend` / `test/e2e-suite` -> `integration` (CI + E2E gate) -> `main` (always deployable).
