# VoiceKhata — Project Context

Voice-first multilingual bookkeeping, *khata* ledger, and inventory copilot for Indian small businesses (kirana stores, dairies, produce stalls, stationery, general stores, and mini-supermarkets).

## Tech Stack
* **Monorepo & Runtime:** Node.js 24 (`npm` workspaces), TypeScript 5.9, Zod 4
* **Frontend (`apps/web`):** Next.js 16 (App Router, `standalone`), React 19, Tailwind CSS v4, `next-intl`, Dexie (IndexedDB offline cache), `qrcode`, `lucide-react`
* **Backend & Worker (`apps/api`):** Fastify 5 (`@fastify/cors`, `@fastify/rate-limit`), `pg-boss` 12 (Postgres-backed cron/job queue), `@google/genai`
* **Database (`packages/db`):** PostgreSQL 16 (`pg_trgm` enabled), Drizzle ORM, `drizzle-kit`
* **Testing & CI:** Vitest 5, Playwright Test, ESLint 10 (`typescript-eslint`), GitHub Actions (`.github/workflows/ci.yml`)
* **Containerization (`infra/` & root compose):** Multi-stage Node 24 Alpine Dockerfiles, `docker-compose.yml`, `docker-compose.prod.yml`, Caddy 2 reverse proxy (auto-TLS)

## Directory Structure
* `plan/` — Team architecture & build specifications (`WORKFLOW.md`, `FEATURES.md`, `DATABASE.md`, `API_AND_VOICE.md`, `UI_UX.md`)
* `apps/web/` — Counter PWA client, offline IndexedDB queue, UPI QR utility, `next-intl` configuration
* `apps/api/` — Fastify HTTP API (`/healthz`, `/api/v1/health`), Gemini client factory, `pg-boss` worker stub
* `packages/shared/` — Shared Zod contracts (`TransactionDraftSchema`, `HealthResponseSchema`) and integer-paise / MRP-inclusive GST helpers
* `packages/db/` — Complete 20-table Drizzle PostgreSQL 16 schema, sequential migrations (`packages/db/drizzle/`), runtime migrator (`migrate.ts`), and `withShopTx`/`withSystemScope` RLS helpers
* `tests/` — Cross-layer Playwright E2E and golden voice regression JSON fixtures
* `infra/` — PostgreSQL init SQL (`pg_trgm`) and Caddy TLS reverse proxy config

## How to Run
* **One-command Windows launcher:** Double-click or run `start.bat` (builds shared libraries, launches API `:4000` + Web `:3000`, opens browser); run `stop.bat` to stop both cleanly
* **Manual local dev:** Copy `.env.example` to `.env`, run `npm install`, then `npm run dev:api` / `npm run dev:web`
* **Verification:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`
* **Containerized (requires Docker Desktop):** `docker compose up --build`

## Implemented So Far
* Monorepo workspace scaffold, TypeScript base config, ESLint, Vitest, Playwright config, Dockerfiles, Compose files, and GitHub Actions CI workflow
* Shared integer-paise currency helpers (`rupeesToPaise`, `formatPaiseAsRupees`, `splitMrpInclusiveTax`) and Zod contracts
* Minimal Fastify `/healthz` + `/api/v1/health` endpoints and Next.js standalone shell

## Known Limitations / TODO
* Non-voice API endpoints & UI routes (`F1`–`F6` auth/onboarding, checkout commit, Khata, FEFO inventory, Galla EOD, Copilot, Q&A) pending per `plan/TEAMMATE_FEATURE_BUILD.md`
* Docker Compose runtime execution not verified on this Windows host yet (Docker Desktop not installed locally)

## Recent Changes
* **2026-11-29:** Completed end-to-end Voice Module upgrades across `@voicekhata/shared`, `@voicekhata/api`, `@voicekhata/web`, and `tests/`: fixed gram-unit scaling and word-boundary customer matching (`500 gram chawal` vs `ram`), added `PURCHASE`/`EXPENSE` (`CASH_EXPENSE`/`OWNER_DRAW`), all 5 `QUERY` specs (`EOD_CASH_SUMMARY`, `CUSTOMER_BALANCE`, `EXPIRY_AT_RISK`, `DEAD_STOCK_CAPITAL`, `COST_MARGIN_WHISPER`), `CORRECTION` `underlyingIntent` preservation, hands-free `voiceAction` (`HOLD_NEW_CART`, `CONFIRM_DRAFT`), and custom catalog/customer context injection (`packages/shared/src/contracts.ts`, `matcher.ts`); implemented modular Fastify voice pipeline (`apps/api/src/modules/voice/sarvam-client.ts`, `gemini-extractor.ts`, `candidate-retriever.ts`, `voice.routes.ts`); hardened `CounterBench` + `BillPreviewDialog` with `<0.5s` noise rejection, MediaRecorder ASR fallback, and frozen `CounterBenchProps.slots` bridge (`apps/web/src/features/playground/`); expanded golden voice evals to 20 multilingual/domain cases (`tests/voice-evals/sample-cases.json`, `tests/integration/voice-evals.test.ts`) and added `/api/v1/voice/parse` integration tests (`apps/api/src/app.test.ts`).
* **2026-11-29:** Implemented the complete 20-table PostgreSQL 16 + Drizzle ORM shared schema (`packages/db/src/schema.ts`, composite tenant FKs, exclusive-arc `ledger_entries`, `stock_movements`, `purchase_receipts`, `daily_cash_registers`, `idempotency_records`, `daily_bill_sequences`, `pg_trgm` GIN indexes), sequential migrations (`0000_extensions`, `0001_shared_schema`, `0002_triggers_and_rls` with append-only triggers and `FORCE ROW LEVEL SECURITY`), `withShopTx`/`withSystemScope` transaction helpers (`packages/db/src/index.ts`), Docker Compose `migrate` service gating, 3 project skills under `.agents/skills/`, and synced teammate docs (`plan/TEAMMATE_FEATURE_BUILD.md`, `plan/DATABASE.md`, `plan/README.md`, `plan/API_AND_VOICE.md`, `plan/WORKFLOW.md`).
* **2026-11-27:** Completed `/qa-release` verification & fixes: kept Payment Split visible on active `CORRECTION` drafts, preserved customer-ambiguity and `RED`-tier warnings during corrections, guarded explicit zero/negative quantities (`0 kilo`, `-5 kilo`) against fallback hallucination, and added `apps/web/src/app/icon.svg`.
* **2026-11-27:** Fixed 6 counter/parser/health bugs: stateful `CORRECTION` patching via `activeResult`, customer disambiguation syncing `draft.customerId`/`customerName`/`ambiguousFields`/`englishSummary` and RED credit warning, spoken numbers > 5 (`chhe`–`sau`) plus unnumbered items after `aur`, decimal `step="0.01"` paise inputs with live `englishSummary` refresh, Dexie `version(3)` hold-cart workspace persistence (`holdCarts`), and Postgres `SELECT 1` readiness check (`503 degraded`) on `/healthz`.
* **2026-11-27:** Added interactive Payment Split controls (`Full Cash` / `Full UPI` / `Full Udhaar` / partial `Cash + UPI + Due Date`), regional paid-verb recognition + `PAYMENT` settlement intent, and synchronous `RootLayout`.
* **2026-11-27:** Added Bill Generation preview (`BillPreviewDialog` with previous *udhaar* separation, UPI QR, receipt copy, and print) and upgraded Dexie offline queue (`version(2)`) to persist & display itemized contents, totals, `View Bill`, and `Load to Counter`.
* **2026-11-27:** Tightened `Fuse.js` matcher (`threshold: 0.28`, exact alias priority) to prevent false matches (`chana dal` -> `Basmati Rice`), added `Chana Dal`/`Moong Dal`/`Cooking Oil`/`Tea`/`Potato`, fixed walk-in cash default, added Gujarati `khataman` recognition, and guarded client hydration against browser-extension DOM attributes (`bis_skin_checked`).
* **2026-11-27:** Added 9-script Unicode Indic transliterator (`packages/shared/src/indic.ts`), inline spoken unit-price overrides, 10-language UI translations (`hi`, `gu`, `mr`, `pa`, `ta`, `te`, `ml`, `bn`, `kn`, `en`), and English translation preview on Draft Cards.
* **2026-11-27:** Added `start.bat` and `stop.bat` launchers in project root (`PROJECT.md`, `README.md`, `plan/WORKFLOW.md` updated).
* **2026-11-27:** Added open-source developer & human test bench tooling (`@fastify/swagger` + `@scalar/fastify-api-reference` at `/reference`, `fuse.js` Hinglish sandbox matcher, `shadcn/ui` Radix Tabs/Dialog primitives, browser Web Speech + RMS mic meter, dynamic UPI QR, and `Dexie.js` offline queue inspection UI).
* **2026-11-27:** Added `.github/workflows/docker-verify.yml` (Docker Buildx builds, non-root check, live Compose runtime smoke checks) and hardened API/Web Dockerfiles (`--chown=node:node`, `npm prune --omit=dev`).
* **2026-11-27:** Added team engineering documentation in `plan/` (`WORKFLOW.md`, `FEATURES.md`, `DATABASE.md`, `API_AND_VOICE.md`, `UI_UX.md`).
* **2026-11-27:** Scaffolded monorepo layout, Docker/Caddy/CI configs, installed workspace dependencies (`chore/dependencies`), and verified lint, typecheck, unit/API tests, build, and production audit.
