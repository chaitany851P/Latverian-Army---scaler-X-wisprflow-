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
* `apps/web/` — Full E2E multi-tab shop PWA (`Counter`, `Khata`, `Inventory`, `Galla / EOD`, `Copilot`), Dexie offline sync queue (`offline-db.ts` v4 + `store-cache-db.ts`), Auth/Onboarding, and `CounterBench`
* `apps/api/` — Fastify HTTP API (`/healthz`, `/api/v1/auth/*`, `/api/v1/shops/*`, `/api/v1/bootstrap`, `/api/v1/transactions/*`, `/api/v1/invoices/*`, `/api/v1/khata/*`, `/api/v1/expenses`, `/api/v1/inventory/*`, `/api/v1/query/*`, `/api/v1/copilot/*`, `/api/v1/voice/*`), plus `pg-boss` worker (`07:00` & `21:30` IST schedules)
* `services/local-voice/` — Containerized local `SYSTRAN/faster-whisper` + FastAPI + `ffmpeg` ASR sidecar (zero cloud keys required)
* `scripts/` — Deterministic SQL shop analytics (`analyze-shop.ts`) and golden voice accuracy CLI (`eval-voice.ts`)
* `packages/shared/` — Locked F1–F6 Zod contracts, multilingual deterministic parser (`matcher.ts`), 9-script Indic transliterator (`indic.ts`), integer-paise / MRP-inclusive GST helpers
* `packages/db/` — Complete 20-table Drizzle PostgreSQL 16 schema, sequential migrations (`0000`–`0003` incl. `0003_fix_upi_vpa_regex`), runtime migrator (`migrate.ts`), and `withShopTx`/`withSystemScope` RLS helpers
* `tests/` — Cross-layer Playwright E2E, integration eval runner, and 20 golden voice regression JSON fixtures
* `infra/` — PostgreSQL init SQL (`pg_trgm`) and Caddy TLS reverse proxy config

## How to Run
* **One-command Windows launcher:** Double-click or run `start.bat` (builds shared libraries, launches API `:4000` + Web `:3000`, opens browser); run `stop.bat` to stop both cleanly
* **Manual local dev:** Copy `.env.example` to `.env`, run `npm install`, run `npm run db:migrate`, then `npm run dev:api`, `npm run dev:worker`, and `npm run dev:web`
* **Local Offline Voice Sidecar (`SYSTRAN/faster-whisper`):** Build & run `services/local-voice` on port `8001` (`VOICE_ASR_PROVIDER=local|auto`, `LOCAL_ASR_URL=http://127.0.0.1:8001`)
* **Verification & Analysis:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npx tsx scripts/eval-voice.ts`, `npx tsx scripts/analyze-shop.ts`
* **Containerized:** `docker compose up --build`

## Implemented So Far
* Complete local & cloud-ready VoiceKhata E2E stack (`F1`–`F6`): PIN Auth + Idempotent 1-Minute Store Onboarding, Bootstrap Sync Cache + FIFO `navigator.locks` Offline Queue, Atomic FEFO Checkout + Void/Partial Returns, Customer *Khata* Ledger + Behavioral Risk + UPI/SMS/Call Reminders, *Galla* Expenses & EOD Closing Reconciler, FEFO Inventory + Loose Bins + Dead Stock + Bulk `bori`/`peti` Purchase Restock, Parameterized Voice Q&A (*"Bol ke Poocho"*) with Counter Privacy Veil (`suppressTts: true`), and `pg-boss` Morning Copilot with human-approval gating
* Offline local `SYSTRAN/faster-whisper` ASR sidecar (`services/local-voice/`) + deterministic shop analytics & voice evaluation scripts (`scripts/analyze-shop.ts`, `scripts/eval-voice.ts`)

## Known Limitations / TODO
* Local Windows `vitest` (`rolldown-binding.win32-x64-msvc.node`) and Python `av._core` `.pyd` wheels are blocked by Windows Application Control policy on this host — verified cleanly inside Linux Podman containers and GitHub Actions `ubuntu-latest` CI
* External paid cloud integrations (`SARVAM_API_KEY`, `GEMINI_API_KEY`) remain optional and disabled in offline local mode

## Recent Changes
* **2026-11-29:** Built the complete offline-first E2E application (`F1`–`F6`) + `SYSTRAN/faster-whisper` local voice sidecar (`services/local-voice/`) + CLI analysis scripts (`scripts/analyze-shop.ts`, `scripts/eval-voice.ts`): implemented Fastify `auth`, `shops`, `transactions`, `void`, `khata`, `expenses`, `inventory`, `query`, `copilot` modules and `pg-boss` worker (`apps/api/src/`); built Next.js multi-tab `ShopWorkspace`, `AuthGate`, `OnboardingWizard`, `OfflineSyncDrawer`, embedded `CounterBench` slots (`QuickTapGrid`, `CustomerRiskBanner`, `ExpenseConfirmCard`, `QueryResultCard` Privacy Veil, `CommitActionBar`), `KhataTab`, `InventoryTab`, `GallaTab`, and `CopilotTab` (`apps/web/src/`); fixed SQL UTF-8 BOMs and added sequential migration `0003_fix_upi_vpa_regex` (`packages/db/drizzle/`); remediated all 17 adversarial `code-reviewer` findings and verified end-to-end against live Podman PostgreSQL 16, live `SYSTRAN/faster-whisper` WAV transcription, and live Playwright browser sessions.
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
