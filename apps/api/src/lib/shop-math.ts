import crypto from "node:crypto";
import {
  dailyCashRegisters,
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
  >,
  options: { includeOwnerPhone?: boolean } = {}
): ShopSummary {
  const includeOwnerPhone = options.includeOwnerPhone ?? true;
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
    isOnboarded: shop.isOnboarded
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
  const [existing] = await tx
    .select()
    .from(dailyCashRegisters)
    .where(and(eq(dailyCashRegisters.shopId, shopId), eq(dailyCashRegisters.businessDate, businessDate)))
    .limit(1);

  let registerRow = existing;
  if (!registerRow) {
    const [shopRow] = await tx
      .select({ openingCashPaise: shops.openingCashPaise })
      .from(shops)
      .where(eq(shops.id, shopId))
      .limit(1);

    const openingFloatPaise = shopRow ? Number(shopRow.openingCashPaise) : 0;

    await tx
      .insert(dailyCashRegisters)
      .values({
        shopId,
        businessDate,
        openingFloatPaise,
        status: "OPEN"
      })
      .onConflictDoNothing({
        target: [dailyCashRegisters.shopId, dailyCashRegisters.businessDate]
      });

    const [created] = await tx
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
  }

  if (
    registerRow.status === "CLOSED" &&
    registerRow.expectedCashPaise !== null &&
    registerRow.upiTotalPaise !== null
  ) {
    return {
      id: registerRow.id,
      businessDate: registerRow.businessDate,
      openingFloatPaise: Number(registerRow.openingFloatPaise),
      expectedCashPaise: Number(registerRow.expectedCashPaise),
      actualCashPaise:
        registerRow.actualCashPaise !== null ? Number(registerRow.actualCashPaise) : null,
      variancePaise: registerRow.variancePaise !== null ? Number(registerRow.variancePaise) : null,
      upiTotalPaise: Number(registerRow.upiTotalPaise),
      status: "CLOSED"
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
    status: registerRow.status === "CLOSED" ? "CLOSED" : "OPEN"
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
