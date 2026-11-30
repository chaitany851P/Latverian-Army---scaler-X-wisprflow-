import crypto from "node:crypto";
import {
  dailyCashRegisters,
  gallaHistoryEvents,
  idempotencyRecords,
  shops,
  type ShopRow,
  type VoiceKhataTx
} from "@voicekhata/db";
import {
  transliterateIndicToLatin,
  type BootstrapCustomer,
  type CashRegisterSummary,
  type GstMode,
  type LocaleCode,
  type RiskTier,
  type ShopSummary,
  type StorePreset
} from "@voicekhata/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyReply } from "fastify";

export class ApiHttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ApiHttpError";
  }
}

export async function sendApiError(reply: FastifyReply, err: ApiHttpError): Promise<void> {
  await reply.status(err.statusCode).send({
    error: err.message,
    code: err.code,
    ...(err.details ?? {})
  });
}

export function extractPgErrorCode(err: unknown): string | null {
  if (!err || typeof err !== "object") {
    return null;
  }
  const direct = (err as { code?: unknown }).code;
  if (typeof direct === "string") {
    return direct;
  }
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string") {
      return causeCode;
    }
    const nested = (cause as { errors?: unknown }).errors;
    if (Array.isArray(nested)) {
      for (const item of nested) {
        const itemCode = extractPgErrorCode(item);
        if (itemCode) return itemCode;
      }
    }
  }
  const errors = (err as { errors?: unknown }).errors;
  if (Array.isArray(errors)) {
    for (const item of errors) {
      const itemCode = extractPgErrorCode(item);
      if (itemCode) return itemCode;
    }
  }
  return null;
}

export interface DbInfraErrorInfo {
  statusCode: 503;
  code: "DB_AUTH_FAILED" | "DB_NOT_FOUND" | "DB_SCHEMA_OUTDATED" | "DB_UNAVAILABLE";
  message: string;
}

export function classifyDbInfraError(err: unknown): DbInfraErrorInfo | null {
  const code = extractPgErrorCode(err);
  const msg = err instanceof Error ? err.message : "";
  if (code === "28P01" || code === "28000" || /password authentication failed/i.test(msg)) {
    return {
      statusCode: 503,
      code: "DB_AUTH_FAILED",
      message: "PostgreSQL authentication failed for DATABASE_URL. Verify local Postgres credentials in .env and restart the API."
    };
  }
  if (code === "3D000") {
    return {
      statusCode: 503,
      code: "DB_NOT_FOUND",
      message: "Target PostgreSQL database does not exist. Create it and run npm run db:migrate."
    };
  }
  if (code === "42P01" || code === "42703") {
    return {
      statusCode: 503,
      code: "DB_SCHEMA_OUTDATED",
      message: "Database tables or columns are missing. Run npm run db:migrate."
    };
  }
  if (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ETIMEDOUT" ||
    code === "08001" ||
    code === "08006" ||
    code === "57P03"
  ) {
    return {
      statusCode: 503,
      code: "DB_UNAVAILABLE",
      message: "PostgreSQL database is unreachable. Ensure PostgreSQL is running and DATABASE_URL is configured."
    };
  }
  return null;
}

export function extractPgErrorConstraint(err: unknown): string | null {
  if (!err || typeof err !== "object") {
    return null;
  }
  const direct = (err as { constraint?: unknown }).constraint;
  if (typeof direct === "string") {
    return direct;
  }
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeConstraint = (cause as { constraint?: unknown }).constraint;
    if (typeof causeConstraint === "string") {
      return causeConstraint;
    }
  }
  return null;
}

export function deterministicUuidFromKey(namespace: string, key: string): string {
  const hash = crypto.createHash("sha256").update(`${namespace}:${key}`).digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    out[k] = canonicalizeValue(v);
  }
  return out;
}

export function hashRequestPayload(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(payload));
  return crypto.createHash("sha256").update(canonicalJson).digest("hex");
}

export function normalizeShopSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || `shop-${crypto.randomBytes(3).toString("hex")}`;
}

export function mapShopRowToSummary(
  shop: Pick<
    ShopRow,
    | "id"
    | "name"
    | "presetType"
    | "defaultLanguage"
    | "gstMode"
    | "upiVpa"
    | "ownerPhone"
    | "gstin"
    | "openingCashPaise"
    | "expiryAlertDays"
    | "isOnboarded"
  > &
    Partial<
      Pick<
        ShopRow,
        | "slug"
        | "customDomain"
        | "timezone"
        | "coldStart"
        | "gallaResetMode"
        | "gallaCustomResetPaise"
        | "gallaMinThresholdPaise"
        | "settings"
      >
    >,
  options: { includeOwnerPhone?: boolean; ownerEmail?: string | null } = {}
): ShopSummary {
  const includeOwnerPhone = options.includeOwnerPhone ?? true;
  const resetMode =
    shop.gallaResetMode === "CUSTOM" || shop.gallaResetMode === "CARRY_FORWARD"
      ? shop.gallaResetMode
      : "ZERO";
  return {
    id: shop.id,
    name: shop.name,
    presetType: shop.presetType as StorePreset,
    defaultLanguage: shop.defaultLanguage as LocaleCode,
    gstMode: shop.gstMode as GstMode,
    upiVpa: shop.upiVpa ?? null,
    ...(includeOwnerPhone ? { ownerPhone: shop.ownerPhone ?? null } : {}),
    gstin: shop.gstin ?? null,
    openingCashPaise: Number(shop.openingCashPaise),
    expiryAlertDays: Number(shop.expiryAlertDays),
    isOnboarded: shop.isOnboarded,
    slug: shop.slug ?? null,
    customDomain: shop.customDomain ?? null,
    timezone: shop.timezone ?? "Asia/Kolkata",
    coldStart: shop.coldStart ?? true,
    gallaResetMode: resetMode,
    gallaCustomResetPaise: Number(shop.gallaCustomResetPaise ?? 0),
    gallaMinThresholdPaise: Number(shop.gallaMinThresholdPaise ?? 0),
    ...(options.ownerEmail !== undefined ? { ownerEmail: options.ownerEmail } : {}),
    ...(shop.settings ? { settings: shop.settings } : {})
  };
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function defaultEndOfMonthDate(isoDate: string): string {
  const parts = isoDate.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const dt = new Date(Date.UTC(year, month, 0));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getLatestCycleDate(businessDate: string, cycleDay: number): { lastCycle: string; prevCycle: string } {
  const parts = businessDate.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  const makeDate = (y: number, m: number, d: number): string => {
    const maxDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const clampedDay = Math.min(d, maxDay);
    const dt = new Date(Date.UTC(y, m - 1, clampedDay));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
  };

  if (day >= cycleDay) {
    const lastCycle = makeDate(year, month, cycleDay);
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const prevCycle = makeDate(prevYear, prevMonth, cycleDay);
    return { lastCycle, prevCycle };
  }

  const lastMonth = month === 1 ? 12 : month - 1;
  const lastYear = month === 1 ? year - 1 : year;
  const lastCycle = makeDate(lastYear, lastMonth, cycleDay);
  const prevMonth = lastMonth === 1 ? 12 : lastMonth - 1;
  const prevYear = lastMonth === 1 ? lastYear - 1 : lastYear;
  const prevCycle = makeDate(prevYear, prevMonth, cycleDay);
  return { lastCycle, prevCycle };
}

export async function computeShopBusinessDate(tx: VoiceKhataTx, shopId: string): Promise<string> {
  const res = await tx.execute(sql`
    SELECT to_char((now() AT TIME ZONE COALESCE(timezone, 'Asia/Kolkata'))::date, 'YYYY-MM-DD') AS business_date
    FROM shops
    WHERE id = ${shopId}::uuid
    LIMIT 1
  `);
  const row = res.rows[0] as { business_date?: string } | undefined;
  if (row?.business_date) {
    return row.business_date;
  }
  const fallback = await tx.execute(sql`
    SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS business_date
  `);
  const fbRow = fallback.rows[0] as { business_date?: string } | undefined;
  return fbRow?.business_date ?? new Date().toISOString().slice(0, 10);
}

interface RawCustomerInfoRow {
  id: string;
  customer_code: string | null;
  display_name: string;
  phone: string | null;
  preferred_lang: string;
  credit_limit_paise: number;
  billing_cycle_day: number | null;
  aliases: string[] | null;
}

interface RawLedgerRiskRow {
  id: string;
  customer_id: string;
  entry_type: string;
  direction: "DEBIT" | "CREDIT";
  amount_paise: number;
  due_date: string | null;
  entry_date: string;
  is_reversed: boolean;
}

export async function computeCustomerRiskSummaries(
  tx: VoiceKhataTx,
  shopId: string,
  businessDate: string,
  customerIds?: string[]
): Promise<Map<string, BootstrapCustomer>> {
  const resultMap = new Map<string, BootstrapCustomer>();
  if (customerIds && customerIds.length === 0) {
    return resultMap;
  }

  const filterClause = customerIds
    ? sql`AND c.id IN (${sql.join(customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`
    : sql``;

  const customerRes = await tx.execute(sql`
    SELECT
      c.id,
      c.customer_code,
      c.display_name,
      c.phone,
      c.preferred_lang,
      c.credit_limit_paise,
      c.billing_cycle_day,
      COALESCE(
        array_agg(DISTINCT ca.alias_normalized) FILTER (WHERE ca.alias_normalized IS NOT NULL),
        '{}'
      ) AS aliases
    FROM customers c
    LEFT JOIN customer_aliases ca
      ON ca.shop_id = c.shop_id AND ca.customer_id = c.id
    WHERE c.shop_id = ${shopId}::uuid
      AND c.is_active = true
      ${filterClause}
    GROUP BY c.id
    ORDER BY c.display_name ASC
  `);

  const customerRows = customerRes.rows as unknown as RawCustomerInfoRow[];
  if (customerRows.length === 0) {
    return resultMap;
  }

  const ledgerFilterClause = customerIds
    ? sql`AND l.customer_id IN (${sql.join(customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`
    : sql``;

  const ledgerRes = await tx.execute(sql`
    SELECT
      l.id,
      l.customer_id,
      l.entry_type,
      l.direction,
      l.amount_paise,
      to_char(l.due_date, 'YYYY-MM-DD') AS due_date,
      to_char(l.entry_date, 'YYYY-MM-DD') AS entry_date,
      EXISTS (
        SELECT 1
        FROM ledger_entries rv
        WHERE rv.shop_id = l.shop_id
          AND rv.reversed_entry_id = l.id
      ) AS is_reversed
    FROM ledger_entries l
    WHERE l.shop_id = ${shopId}::uuid
      AND l.party_type = 'CUSTOMER'
      AND l.customer_id IS NOT NULL
      ${ledgerFilterClause}
    ORDER BY l.entry_date ASC, l.created_at ASC, l.id ASC
  `);

  const ledgerRows = ledgerRes.rows as unknown as RawLedgerRiskRow[];
  const entriesByCustomer = new Map<string, RawLedgerRiskRow[]>();
  for (const row of ledgerRows) {
    const list = entriesByCustomer.get(row.customer_id);
    if (list) {
      list.push(row);
    } else {
      entriesByCustomer.set(row.customer_id, [row]);
    }
  }

  const recentPaymentCutoff = addDaysIso(businessDate, -35);
  const dueSoonCutoff = addDaysIso(businessDate, 3);

  for (const c of customerRows) {
    const entries = entriesByCustomer.get(c.id) ?? [];
    let balancePaise = 0;
    let totalCredits = 0;
    let lastPaymentDate: string | null = null;

    const debits: RawLedgerRiskRow[] = [];
    for (const entry of entries) {
      const amt = Number(entry.amount_paise);
      balancePaise += entry.direction === "DEBIT" ? amt : -amt;

      if (entry.is_reversed || entry.entry_type === "VOID_REVERSAL") {
        continue;
      }

      if (entry.direction === "CREDIT") {
        totalCredits += amt;
        if (
          (entry.entry_type === "CASH_IN" || entry.entry_type === "UPI_IN") &&
          (lastPaymentDate === null || entry.entry_date > lastPaymentDate)
        ) {
          lastPaymentDate = entry.entry_date;
        }
      } else {
        debits.push(entry);
      }
    }

    let remainingCredit = totalCredits;
    let oldestDueDate: string | null = null;
    let oldestUnpaidEntryDate: string | null = null;
    let overdueSaleDueDate: string | null = null;

    for (const debit of debits) {
      const debitAmt = Number(debit.amount_paise);
      const covered = Math.min(remainingCredit, debitAmt);
      remainingCredit -= covered;
      const unpaid = debitAmt - covered;

      if (unpaid > 0) {
        if (oldestUnpaidEntryDate === null || debit.entry_date < oldestUnpaidEntryDate) {
          oldestUnpaidEntryDate = debit.entry_date;
        }
        if (debit.due_date !== null) {
          if (oldestDueDate === null || debit.due_date < oldestDueDate) {
            oldestDueDate = debit.due_date;
          }
          if (
            debit.entry_type === "SALE_DEBIT" &&
            debit.due_date < businessDate &&
            (overdueSaleDueDate === null || debit.due_date < overdueSaleDueDate)
          ) {
            overdueSaleDueDate = debit.due_date;
          }
        }
      }
    }

    if (balancePaise <= 0) {
      oldestDueDate = null;
    }

    const creditLimitPaise = Number(c.credit_limit_paise);
    const overLimit = creditLimitPaise > 0 && balancePaise > creditLimitPaise;
    const nearLimit = creditLimitPaise > 0 && balancePaise >= Math.round(creditLimitPaise * 0.75);
    const dueSoon = oldestDueDate !== null && oldestDueDate <= dueSoonCutoff;

    let riskTier: RiskTier = "GREEN";
    if (balancePaise > 0) {
      const billingCycleDay = c.billing_cycle_day !== null ? Number(c.billing_cycle_day) : null;
      if (billingCycleDay !== null) {
        const { lastCycle, prevCycle } = getLatestCycleDate(businessDate, billingCycleDay);
        const paidRecently = lastPaymentDate !== null && lastPaymentDate >= recentPaymentCutoff;
        const missedPreviousCycle =
          oldestUnpaidEntryDate !== null && oldestUnpaidEntryDate < prevCycle;
        const pastCycleGrace =
          overdueSaleDueDate !== null &&
          (businessDate > addDaysIso(overdueSaleDueDate, paidRecently ? 5 : 2) ||
            overdueSaleDueDate < lastCycle);

        if (overLimit || missedPreviousCycle || pastCycleGrace) {
          riskTier = "RED";
        } else if (overdueSaleDueDate !== null || nearLimit || dueSoon) {
          riskTier = "AMBER";
        }
      } else {
        if (overLimit || overdueSaleDueDate !== null) {
          riskTier = "RED";
        } else if (nearLimit || dueSoon) {
          riskTier = "AMBER";
        }
      }
    }

    const aliases =
      c.aliases && c.aliases.length > 0
        ? c.aliases
        : [transliterateIndicToLatin(c.display_name)].filter((a) => a.length > 0);

    resultMap.set(c.id, {
      id: c.id,
      customerCode: c.customer_code ?? null,
      displayName: c.display_name,
      phone: c.phone ?? null,
      aliases,
      preferredLang: c.preferred_lang as LocaleCode,
      creditLimitPaise,
      billingCycleDay: c.billing_cycle_day !== null ? Number(c.billing_cycle_day) : null,
      balancePaise,
      riskTier,
      oldestDueDate
    });
  }

  return resultMap;
}

export async function computeLiveRegisterTotals(
  tx: VoiceKhataTx,
  shopId: string,
  businessDate: string,
  openingFloatPaise: number
): Promise<{ expectedCashPaise: number; upiTotalPaise: number }> {
  const cashCalcRes = await tx.execute(sql`
    SELECT
      (
        COALESCE((
          SELECT SUM(i.cash_paid_paise - i.change_returned_paise)
          FROM invoices i
          WHERE i.shop_id = ${shopId}::uuid
            AND i.business_date = ${businessDate}::date
        ), 0)
        +
        COALESCE((
          SELECT SUM(l.amount_paise)
          FROM ledger_entries l
          WHERE l.shop_id = ${shopId}::uuid
            AND l.entry_date = ${businessDate}::date
            AND l.entry_type = 'CASH_IN'
            AND l.invoice_id IS NULL
        ), 0)
        -
        COALESCE((
          SELECT SUM(ce.amount_paise)
          FROM cash_expenses ce
          WHERE ce.shop_id = ${shopId}::uuid
            AND ce.expense_date = ${businessDate}::date
            AND ce.payment_mode = 'CASH'
            AND ce.status = 'COMMITTED'
        ), 0)
        -
        COALESCE((
          SELECT SUM(pr.cash_paid_paise)
          FROM purchase_receipts pr
          WHERE pr.shop_id = ${shopId}::uuid
            AND pr.purchase_date = ${businessDate}::date
            AND pr.status = 'COMMITTED'
        ), 0)
        -
        COALESCE((
          SELECT SUM(l.amount_paise)
          FROM ledger_entries l
          WHERE l.shop_id = ${shopId}::uuid
            AND l.entry_date = ${businessDate}::date
            AND l.entry_type = 'SUPPLIER_PAY'
            AND l.payment_mode = 'CASH'
            AND l.purchase_receipt_id IS NULL
        ), 0)
        -
        COALESCE((
          SELECT SUM(COALESCE((ir.response_body->>'refundCashPaise')::bigint, 0))
          FROM idempotency_records ir
          WHERE ir.shop_id = ${shopId}::uuid
            AND ir.status = 'COMMITTED'
            AND ir.intent IN ('VOID', 'RETURN')
            AND ir.response_body->>'businessDate' = ${businessDate}
        ), 0)
        -
        COALESCE((
          SELECT SUM(i.void_refund_cash_paise)
          FROM invoices i
          WHERE i.shop_id = ${shopId}::uuid
            AND i.void_business_date = ${businessDate}::date
            AND i.status = 'VOIDED'
            AND NOT EXISTS (
              SELECT 1
              FROM idempotency_records ir
              WHERE ir.shop_id = i.shop_id
                AND ir.status = 'COMMITTED'
                AND ir.intent IN ('VOID', 'RETURN')
                AND ir.target_id = i.id
            )
        ), 0)
      )::bigint AS net_cash_delta_paise,
      (
        COALESCE((
          SELECT SUM(i.upi_paid_paise)
          FROM invoices i
          WHERE i.shop_id = ${shopId}::uuid
            AND i.business_date = ${businessDate}::date
        ), 0)
        +
        COALESCE((
          SELECT SUM(l.amount_paise)
          FROM ledger_entries l
          WHERE l.shop_id = ${shopId}::uuid
            AND l.entry_date = ${businessDate}::date
            AND l.entry_type = 'UPI_IN'
            AND l.invoice_id IS NULL
        ), 0)
        -
        COALESCE((
          SELECT SUM(COALESCE((ir.response_body->>'refundUpiPaise')::bigint, 0))
          FROM idempotency_records ir
          WHERE ir.shop_id = ${shopId}::uuid
            AND ir.status = 'COMMITTED'
            AND ir.intent IN ('VOID', 'RETURN')
            AND ir.response_body->>'businessDate' = ${businessDate}
        ), 0)
        -
        COALESCE((
          SELECT SUM(i.void_refund_upi_paise)
          FROM invoices i
          WHERE i.shop_id = ${shopId}::uuid
            AND i.void_business_date = ${businessDate}::date
            AND i.status = 'VOIDED'
            AND NOT EXISTS (
              SELECT 1
              FROM idempotency_records ir
              WHERE ir.shop_id = i.shop_id
                AND ir.status = 'COMMITTED'
                AND ir.intent IN ('VOID', 'RETURN')
                AND ir.target_id = i.id
            )
        ), 0)
      )::bigint AS upi_total_paise
  `);

  const calcRow = cashCalcRes.rows[0] as
    | { net_cash_delta_paise?: number | string; upi_total_paise?: number | string }
    | undefined;
  const netCashDelta = Number(calcRow?.net_cash_delta_paise ?? 0);
  const upiTotal = Math.max(0, Number(calcRow?.upi_total_paise ?? 0));

  return {
    expectedCashPaise: openingFloatPaise + netCashDelta,
    upiTotalPaise: upiTotal
  };
}

export async function getOrOpenDailyRegister(
  tx: VoiceKhataTx,
  shopId: string,
  businessDate: string
): Promise<CashRegisterSummary> {
  const [shopConfig] = await tx
    .select({
      openingCashPaise: shops.openingCashPaise,
      gallaResetMode: shops.gallaResetMode,
      gallaCustomResetPaise: shops.gallaCustomResetPaise,
      gallaMinThresholdPaise: shops.gallaMinThresholdPaise
    })
    .from(shops)
    .where(eq(shops.id, shopId))
    .limit(1);

  const resetModeRaw = shopConfig?.gallaResetMode;
  const resetMode: "ZERO" | "CUSTOM" | "CARRY_FORWARD" =
    resetModeRaw === "CUSTOM" || resetModeRaw === "CARRY_FORWARD" ? resetModeRaw : "ZERO";
  const minThresholdPaise = Math.max(0, Number(shopConfig?.gallaMinThresholdPaise ?? 0));

  const [existing] = await tx
    .select()
    .from(dailyCashRegisters)
    .where(and(eq(dailyCashRegisters.shopId, shopId), eq(dailyCashRegisters.businessDate, businessDate)))
    .limit(1);

  let registerRow = existing;
  if (!registerRow) {
    const prevRegRes = await tx.execute(sql`
      SELECT
        business_date,
        opening_float_paise,
        expected_cash_paise,
        actual_cash_paise
      FROM daily_cash_registers
      WHERE shop_id = ${shopId}::uuid
        AND business_date < ${businessDate}::date
      ORDER BY business_date DESC
      LIMIT 1
    `);
    const prevReg = prevRegRes.rows[0] as
      | {
          business_date?: string;
          opening_float_paise?: number | string;
          expected_cash_paise?: number | string | null;
          actual_cash_paise?: number | string | null;
        }
      | undefined;

    let openingFloatPaise: number;
    if (!prevReg) {
      openingFloatPaise = shopConfig ? Number(shopConfig.openingCashPaise) : 0;
    } else if (resetMode === "CUSTOM") {
      openingFloatPaise = Math.max(0, Number(shopConfig?.gallaCustomResetPaise ?? 0));
    } else if (resetMode === "CARRY_FORWARD") {
      if (prevReg.actual_cash_paise !== null && prevReg.actual_cash_paise !== undefined) {
        openingFloatPaise = Math.max(0, Number(prevReg.actual_cash_paise));
      } else if (prevReg.expected_cash_paise !== null && prevReg.expected_cash_paise !== undefined) {
        openingFloatPaise = Math.max(0, Number(prevReg.expected_cash_paise));
      } else if (prevReg.business_date) {
        const livePrev = await computeLiveRegisterTotals(
          tx,
          shopId,
          prevReg.business_date,
          Math.max(0, Number(prevReg.opening_float_paise ?? 0))
        );
        openingFloatPaise = Math.max(0, livePrev.expectedCashPaise);
      } else {
        openingFloatPaise = 0;
      }
    } else {
      openingFloatPaise = 0;
    }

    const inserted = await tx
      .insert(dailyCashRegisters)
      .values({
        shopId,
        businessDate,
        openingFloatPaise,
        status: "OPEN"
      })
      .onConflictDoNothing({
        target: [dailyCashRegisters.shopId, dailyCashRegisters.businessDate]
      })
      .returning();

    const [created] = inserted.length
      ? inserted
      : await tx
          .select()
          .from(dailyCashRegisters)
          .where(
            and(eq(dailyCashRegisters.shopId, shopId), eq(dailyCashRegisters.businessDate, businessDate))
          )
          .limit(1);

    if (!created) {
      throw new Error(`Failed to open daily cash register for ${shopId} on ${businessDate}`);
    }
    registerRow = created;

    if (inserted.length > 0) {
      await tx.insert(gallaHistoryEvents).values({
        shopId,
        registerId: created.id,
        businessDate,
        eventType: "DAILY_RESET",
        amountDeltaPaise: openingFloatPaise,
        balanceAfterPaise: openingFloatPaise,
        note: `New day opened with mode ${resetMode}`
      });
    }
  }

  if (
    registerRow.status === "CLOSED" &&
    registerRow.expectedCashPaise !== null &&
    registerRow.upiTotalPaise !== null
  ) {
    const expectedCashPaise = Number(registerRow.expectedCashPaise);
    return {
      id: registerRow.id,
      businessDate: registerRow.businessDate,
      openingFloatPaise: Number(registerRow.openingFloatPaise),
      expectedCashPaise,
      actualCashPaise:
        registerRow.actualCashPaise !== null ? Number(registerRow.actualCashPaise) : null,
      variancePaise: registerRow.variancePaise !== null ? Number(registerRow.variancePaise) : null,
      upiTotalPaise: Number(registerRow.upiTotalPaise),
      status: "CLOSED",
      minThresholdPaise,
      isBelowThreshold: minThresholdPaise > 0 && expectedCashPaise < minThresholdPaise,
      resetMode
    };
  }

  const openingFloat = Number(registerRow.openingFloatPaise);
  const { expectedCashPaise, upiTotalPaise } = await computeLiveRegisterTotals(
    tx,
    shopId,
    businessDate,
    openingFloat
  );

  return {
    id: registerRow.id,
    businessDate: registerRow.businessDate,
    openingFloatPaise: openingFloat,
    expectedCashPaise,
    actualCashPaise: registerRow.actualCashPaise !== null ? Number(registerRow.actualCashPaise) : null,
    variancePaise: registerRow.variancePaise !== null ? Number(registerRow.variancePaise) : null,
    upiTotalPaise,
    status: registerRow.status === "CLOSED" ? "CLOSED" : "OPEN",
    minThresholdPaise,
    isBelowThreshold: minThresholdPaise > 0 && expectedCashPaise < minThresholdPaise,
    resetMode
  };
}

export async function assertRegisterOpen(
  tx: VoiceKhataTx,
  shopId: string,
  businessDate: string
): Promise<CashRegisterSummary> {
  const register = await getOrOpenDailyRegister(tx, shopId, businessDate);
  if (register.status === "CLOSED") {
    throw new ApiHttpError(
      409,
      "REGISTER_CLOSED",
      `Cash register for ${businessDate} is closed; open next business day or reopen.`
    );
  }
  return register;
}

export type IdempotencyIntent =
  | "SALE"
  | "PAYMENT"
  | "EXPENSE"
  | "PURCHASE"
  | "VOID"
  | "RETURN"
  | "ONBOARDING";

export type AcquireIdempotencyResult =
  | { kind: "ACQUIRED"; recordId: string }
  | { kind: "REPLAY"; responseStatus: number; responseBody: Record<string, unknown> }
  | { kind: "CONFLICT_HASH_MISMATCH" }
  | { kind: "IN_PROGRESS" };

export async function acquireIdempotencyRecord(
  tx: VoiceKhataTx,
  params: {
    shopId: string;
    idempotencyKey: string;
    intent: IdempotencyIntent;
    requestHash: string;
    clientCreatedAt?: Date;
  }
): Promise<AcquireIdempotencyResult> {
  const inserted = await tx
    .insert(idempotencyRecords)
    .values({
      shopId: params.shopId,
      idempotencyKey: params.idempotencyKey,
      intent: params.intent,
      requestHash: params.requestHash,
      status: "PROCESSING",
      ...(params.clientCreatedAt ? { clientCreatedAt: params.clientCreatedAt } : {})
    })
    .onConflictDoNothing({
      target: [idempotencyRecords.shopId, idempotencyRecords.idempotencyKey]
    })
    .returning({ id: idempotencyRecords.id });

  const created = inserted[0];
  if (created) {
    return { kind: "ACQUIRED", recordId: created.id };
  }

  const lockedRes = await tx.execute(sql`
    SELECT id, request_hash, status, response_status, response_body
    FROM idempotency_records
    WHERE shop_id = ${params.shopId}::uuid
      AND idempotency_key = ${params.idempotencyKey}
    FOR UPDATE
  `);

  const existing = lockedRes.rows[0] as
    | {
        id: string;
        request_hash: string;
        status: string;
        response_status: number | null;
        response_body: Record<string, unknown> | null;
      }
    | undefined;

  if (!existing) {
    throw new Error("Idempotency record disappeared during lock acquisition");
  }

  if (existing.request_hash !== params.requestHash) {
    return { kind: "CONFLICT_HASH_MISMATCH" };
  }

  if (existing.status === "COMMITTED" && existing.response_body !== null) {
    return {
      kind: "REPLAY",
      responseStatus: existing.response_status ?? 200,
      responseBody: existing.response_body
    };
  }

  if (existing.status === "FAILED") {
    await tx
      .update(idempotencyRecords)
      .set({ status: "PROCESSING" })
      .where(eq(idempotencyRecords.id, existing.id));
    return { kind: "ACQUIRED", recordId: existing.id };
  }

  return { kind: "IN_PROGRESS" };
}

export async function completeIdempotencyRecord(
  tx: VoiceKhataTx,
  params: {
    shopId: string;
    idempotencyKey: string;
    targetTable: string;
    targetId: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
  }
): Promise<void> {
  await tx
    .update(idempotencyRecords)
    .set({
      status: "COMMITTED",
      targetTable: params.targetTable,
      targetId: params.targetId,
      responseStatus: params.responseStatus,
      responseBody: params.responseBody
    })
    .where(
      and(
        eq(idempotencyRecords.shopId, params.shopId),
        eq(idempotencyRecords.idempotencyKey, params.idempotencyKey)
      )
    );
}
