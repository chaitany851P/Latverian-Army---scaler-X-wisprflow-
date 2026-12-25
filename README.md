# MunimJi

Voice-first multilingual bookkeeping, *khata* ledger, and inventory copilot for Indian small businesses.

[Hindi and Hinglish speech setup, model results and voice-to-bill checks](./services/local-voice/README.md)

## Team Planning Docs

See [`plan/README.md`](./plan/README.md) for development workflow, database ERD/schema, voice & API contracts, feature cutlines, and UI/UX specs.

## Workspace Layout

* `apps/web` — Next.js PWA counter client (`Dexie` offline store, `next-intl` i18n, dynamic UPI QR)
* `apps/api` — Fastify API server + `pg-boss` background cron/job worker
* `packages/shared` — Shared `Zod` contracts & integer-paise financial math
* `packages/db` — Drizzle ORM PostgreSQL schema (`pg_trgm` enabled)
* `tests/` — Cross-layer integration, Playwright E2E, and voice regression fixtures
* `infra/` — PostgreSQL init SQL and Caddy automatic HTTPS reverse proxy

## Local Development

**Windows Quick Start:** Run `start.bat` (auto-creates `.env`, builds shared libs, launches API `:4000` + Web `:3000`, opens browser) and `stop.bat` to stop.

```bash
cp .env.example .env
npm install
npm test
npm run typecheck
npm run lint
npm run build
```

## Containerized Stack

```bash
docker compose up --build
```
