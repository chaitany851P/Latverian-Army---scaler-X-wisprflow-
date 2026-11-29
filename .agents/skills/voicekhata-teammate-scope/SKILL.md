---
name: voicekhata-teammate-scope
description: Domain rules and UI/worker guardrails for VoiceKhata non-voice features (Onboarding, Khata, FEFO/Loose Inventory, Galla EOD, Copilot, and Voice Q&A templates).
---

# VoiceKhata Non-Voice Feature Rules (F1–F6)

Follow `plan/TEAMMATE_FEATURE_BUILD.md` as the single implementation sequence.

## 1. Domain & Security Guardrails
- **Parameterized Voice Q&A (`"Bol ke Poocho"`):** Map spoken `queryId` (`EOD_CASH_SUMMARY`, `CUSTOMER_BALANCE`, `EXPIRY_AT_RISK`, `DEAD_STOCK_CAPITAL`, `COST_MARGIN_WHISPER`) to audited static Drizzle queries inside `withShopTx`. Never let LLMs generate SQL strings.
- **Audio & Counter Privacy (`suppressTts: true`):** Wholesale costs (`cost_price_paise`), margins, *galla* cash balances, Dead-Stock capital, and `RED`-tier overdue warnings must carry `suppressTts: true` when sensitive and render behind the UI Privacy Veil toggle without triggering `speechSynthesis`.
- **Behavioral Risk (`billing_cycle_day`):** Monthly-cycle customers settling on schedule stay `GREEN` or `AMBER` even if nominal invoice balance rises mid-month; escalate to `RED` only when overdue past grace/due date or exceeding `credit_limit_paise` outside their cycle.
- **Inventory Rules:**
  - Packed SKUs deduct FEFO (`expiry_date ASC NULLS LAST`) via `stock_movements`.
  - Loose SKUs track bin freshness using `loose_bins.bin_last_emptied_at` against `products.freshness_window_days`.
  - Reorder formula uses `((weighted 7d/30d daily velocity * supplier.lead_time_days) + safety_buffer)` once `>= 14` days of sales exist, falling back to `products.min_threshold_base` during the 14-day cold start.
- **Human Approval Gate:** Morning Copilot (`daily_copilot_actions`) never mutates `sell_price_paise` or discounts automatically; price advisories and clearance markdowns take effect only on `POST /api/v1/copilot/actions/:id/approve`.

## 2. UI, Accessibility & CI Stability
- Minimum `16px` body font, `min-h-[48px]` touch controls, `tabular-nums` on all prices/quantities, `step="0.01"` on rupee inputs, zero indigo/violet colors, and color+icon+text labels for status badges.
- Store new non-voice UI translations in `apps/web/src/messages/feature-translations.ts`, leaving `translations.ts` untouched.
- Keep `/` usable or immediately accessible to sandbox verification (`tests/e2e/health.spec.ts` checks `"VoiceKhata"`, `"Draft Card"`, and `"Generate Bill"`), and run `npm run lint && npm run typecheck && npm test && npm run build` before merging to `integration`.
