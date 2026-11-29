import {
  dailyCashRegisters,
  dailyCopilotActions,
  shops,
  type VoiceKhataTx
} from "@voicekhata/db";
import { eq, sql } from "drizzle-orm";
import {
  addDaysIso,
  computeCustomerRiskSummaries,
  computeLiveRegisterTotals,
  getOrOpenDailyRegister
} from "../../lib/shop-math.js";

interface RawCopilotExpiryRow {
  batch_id: string;
  product_id: string;
  canonical_name: string;
  batch_no: string | null;
  qty_remaining_base: number | string;
  sell_unit_name: string;
  sell_price_paise: number | string;
  expiry_date: string;
  days_left: number | string;
}

interface RawCopilotProductMetricsRow {
  product_id: string;
  canonical_name: string;
  sell_unit_name: string;
  sell_unit_base_qty: number | string;
  purchase_unit_name: string | null;
  conversion_factor_base: number | string;
  sell_price_paise: number | string;
  cost_price_paise: number | string;
  min_threshold_base: number | string;
  is_seasonal: boolean;
  seasonal_snoozed_until: string | null;
  supplier_name: string | null;
  lead_time_days: number | string;
  available_qty_base: number | string;
  sale_7d_base: number | string;
  sale_30d_base: number | string;
  has_aged_stock_30d: boolean;
}

export async function generateDailyCopilotForShop(
  tx: VoiceKhataTx,
  shopId: string,
  runDate: string
): Promise<number> {
  const [shopRow] = await tx
    .select({
      id: shops.id,
      expiryAlertDays: shops.expiryAlertDays
    })
    .from(shops)
    .where(eq(shops.id, shopId))
    .limit(1);

  if (!shopRow) {
    return 0;
  }

  const expiryAlertDays = Number(shopRow.expiryAlertDays);
  const actionsToInsert: Array<{
    shopId: string;
    runDate: string;
    actionType: "PRICE_ADVISORY" | "EXPIRY_CLEARANCE" | "RESTOCK_PO" | "OVERDUE_UDHAAR";
    dedupeKey: string;
    productId: string | null;
    batchId: string | null;
    customerId: string | null;
    payload: Record<string, unknown>;
  }> = [];

  // 1. EXPIRY_CLEARANCE for batches expiring within shop.expiryAlertDays
  const expiryRes = await tx.execute(sql`
    SELECT
      b.id AS batch_id,
      b.product_id,
      p.canonical_name,
      b.batch_no,
      b.qty_remaining_base,
      p.sell_unit_name,
      p.sell_price_paise,
      to_char(b.expiry_date, 'YYYY-MM-DD') AS expiry_date,
      (b.expiry_date - ${runDate}::date)::int AS days_left
    FROM inventory_batches b
    INNER JOIN products p
      ON p.shop_id = b.shop_id AND p.id = b.product_id
    WHERE b.shop_id = ${shopId}::uuid
      AND b.status = 'ACTIVE'
      AND b.qty_remaining_base > 0
      AND b.expiry_date IS NOT NULL
      AND p.is_active = true
      AND (b.expiry_date - ${runDate}::date) <= ${expiryAlertDays}
    ORDER BY b.expiry_date ASC, b.received_at ASC, b.id ASC
  `);

  for (const row of expiryRes.rows as unknown as RawCopilotExpiryRow[]) {
    const daysLeft = Number(row.days_left);
    const currentPricePaise = Number(row.sell_price_paise);
    const discountPercent = daysLeft <= 0 ? 30 : daysLeft <= 2 ? 25 : 15;
    const suggestedPricePaise = Math.max(
      100,
      Math.round((currentPricePaise * (100 - discountPercent)) / 100)
    );
    actionsToInsert.push({
      shopId,
      runDate,
      actionType: "EXPIRY_CLEARANCE",
      dedupeKey: `expiry:${row.batch_id}`,
      productId: row.product_id,
      batchId: row.batch_id,
      customerId: null,
      payload: {
        title: `Clearance: ${row.canonical_name}`,
        canonicalName: row.canonical_name,
        batchNo: row.batch_no,
        expiryDate: row.expiry_date,
        daysLeft,
        qtyRemainingBase: Number(row.qty_remaining_base),
        unitLabel: row.sell_unit_name,
        currentPricePaise,
        suggestedPricePaise,
        discountPercent,
        reason:
          daysLeft < 0
            ? `Expired ${Math.abs(daysLeft)} day(s) ago`
            : daysLeft === 0
              ? "Expires today"
              : `Expires in ${daysLeft} day(s)`
      }
    });
  }

  // 2 & 4. RESTOCK_PO and PRICE_ADVISORY (dead stock)
  const historyRes = await tx.execute(sql`
    SELECT
      MIN(created_at) <= now() - interval '14 days' AS has_14d_history
    FROM stock_movements
    WHERE shop_id = ${shopId}::uuid
      AND movement_type = 'SALE_OUT'
  `);
  const has14dHistory = Boolean(
    (historyRes.rows[0] as { has_14d_history?: boolean | null } | undefined)?.has_14d_history
  );

  const metricsRes = await tx.execute(sql`
    SELECT
      p.id AS product_id,
      p.canonical_name,
      p.sell_unit_name,
      p.sell_unit_base_qty,
      p.purchase_unit_name,
      p.conversion_factor_base,
      p.sell_price_paise,
      p.cost_price_paise,
      p.min_threshold_base,
      p.is_seasonal,
      to_char(p.seasonal_snoozed_until, 'YYYY-MM-DD') AS seasonal_snoozed_until,
      s.name AS supplier_name,
      COALESCE(s.lead_time_days, 2)::int AS lead_time_days,
      CASE
        WHEN p.sku_type = 'packed' THEN COALESCE(b.batch_qty, 0)
        ELSE COALESCE(lb.qty_remaining_base, 0)
      END::bigint AS available_qty_base,
      COALESCE(sm.sale_7d_base, 0)::bigint AS sale_7d_base,
      COALESCE(sm.sale_30d_base, 0)::bigint AS sale_30d_base,
      (
        COALESCE(b.has_aged_batch, false)
        OR COALESCE(lb.last_restocked_at <= now() - interval '30 days', false)
        OR COALESCE(sm.has_aged_intake, false)
      ) AS has_aged_stock_30d
    FROM products p
    LEFT JOIN suppliers s
      ON s.shop_id = p.shop_id AND s.id = p.supplier_id
    LEFT JOIN (
      SELECT
        shop_id,
        product_id,
        SUM(qty_remaining_base)::bigint AS batch_qty,
        BOOL_OR(received_at <= now() - interval '30 days') AS has_aged_batch
      FROM inventory_batches
      WHERE shop_id = ${shopId}::uuid AND status = 'ACTIVE' AND qty_remaining_base > 0
      GROUP BY shop_id, product_id
    ) b
      ON b.shop_id = p.shop_id AND b.product_id = p.id
    LEFT JOIN loose_bins lb
      ON lb.shop_id = p.shop_id AND lb.product_id = p.id
    LEFT JOIN (
      SELECT
        shop_id,
        product_id,
        COALESCE(SUM(-qty_delta_base) FILTER (
          WHERE movement_type = 'SALE_OUT' AND created_at >= now() - interval '7 days'
        ), 0)::bigint AS sale_7d_base,
        COALESCE(SUM(-qty_delta_base) FILTER (
          WHERE movement_type = 'SALE_OUT' AND created_at >= now() - interval '30 days'
        ), 0)::bigint AS sale_30d_base,
        BOOL_OR(
          movement_type IN ('OPENING_STOCK', 'PURCHASE_IN')
          AND created_at <= now() - interval '30 days'
        ) AS has_aged_intake
      FROM stock_movements
      WHERE shop_id = ${shopId}::uuid
      GROUP BY shop_id, product_id
    ) sm
      ON sm.shop_id = p.shop_id AND sm.product_id = p.id
    WHERE p.shop_id = ${shopId}::uuid
      AND p.is_active = true
    ORDER BY p.canonical_name ASC
  `);

  for (const row of metricsRes.rows as unknown as RawCopilotProductMetricsRow[]) {
    const availableQtyBase = Number(row.available_qty_base);
    const sellUnitBaseQty = Math.max(1, Number(row.sell_unit_base_qty));
    const conversionFactorBase = Math.max(1, Number(row.conversion_factor_base));
    const sellPricePaise = Math.max(0, Number(row.sell_price_paise));
    const costPricePaise = Math.max(0, Number(row.cost_price_paise));
    const minThresholdBase = Math.max(0, Number(row.min_threshold_base));
    const leadTimeDays = Math.max(1, Number(row.lead_time_days));
    const sale7d = Math.max(0, Number(row.sale_7d_base));
    const sale30d = Math.max(0, Number(row.sale_30d_base));

    let mode: "VELOCITY_14D" | "MIN_THRESHOLD_COLD_START" = "MIN_THRESHOLD_COLD_START";
    let thresholdBase = minThresholdBase;

    if (has14dHistory && sale30d > 0) {
      mode = "VELOCITY_14D";
      const weightedDaily = 0.6 * (sale7d / 7) + 0.4 * (sale30d / 30);
      const safetyBuffer = Math.round(weightedDaily * 2);
      thresholdBase = Math.max(
        minThresholdBase,
        Math.ceil(weightedDaily * leadTimeDays) + safetyBuffer
      );
    }

    if (thresholdBase > 0 && availableQtyBase <= thresholdBase) {
      const suggestedOrderBase = Math.max(
        conversionFactorBase,
        thresholdBase * 2 - availableQtyBase
      );
      const suggestedPurchaseUnits = Math.max(1, Math.ceil(suggestedOrderBase / conversionFactorBase));
      const estimatedCostPaise = Math.round(
        (suggestedOrderBase * costPricePaise) / sellUnitBaseQty
      );

      actionsToInsert.push({
        shopId,
        runDate,
        actionType: "RESTOCK_PO",
        dedupeKey: `restock:${row.product_id}`,
        productId: row.product_id,
        batchId: null,
        customerId: null,
        payload: {
          title: `Restock: ${row.canonical_name}`,
          canonicalName: row.canonical_name,
          supplierName: row.supplier_name ?? "Local Wholesale Mandi",
          availableQtyBase,
          thresholdBase,
          suggestedOrderBase,
          suggestedPurchaseUnits,
          purchaseUnitName: row.purchase_unit_name ?? row.sell_unit_name,
          unitLabel: row.sell_unit_name,
          estimatedCostPaise,
          mode
        }
      });
    }

    const snoozed =
      row.is_seasonal &&
      row.seasonal_snoozed_until !== null &&
      row.seasonal_snoozed_until >= runDate;

    if (availableQtyBase > 0 && sale30d === 0 && row.has_aged_stock_30d && !snoozed) {
      const lockedCapitalPaise = Math.round((availableQtyBase * costPricePaise) / sellUnitBaseQty);
      const suggestedPricePaise = Math.max(
        100,
        costPricePaise > 0
          ? Math.max(costPricePaise, Math.round(sellPricePaise * 0.9))
          : Math.round(sellPricePaise * 0.9)
      );

      actionsToInsert.push({
        shopId,
        runDate,
        actionType: "PRICE_ADVISORY",
        dedupeKey: `deadstock:${row.product_id}`,
        productId: row.product_id,
        batchId: null,
        customerId: null,
        payload: {
          title: `Dead-stock markdown: ${row.canonical_name}`,
          canonicalName: row.canonical_name,
          availableQtyBase,
          sellUnitBaseQty,
          unitLabel: row.sell_unit_name,
          lockedCapitalPaise,
          currentPricePaise: sellPricePaise,
          suggestedPricePaise,
          costPricePaise,
          reason: "0 sales in 30 days"
        }
      });
    }
  }

  // 3. OVERDUE_UDHAAR for RED overdue customers
  const customerMap = await computeCustomerRiskSummaries(tx, shopId, runDate);
  for (const customer of customerMap.values()) {
    if (customer.riskTier === "RED" && customer.balancePaise > 0) {
      actionsToInsert.push({
        shopId,
        runDate,
        actionType: "OVERDUE_UDHAAR",
        dedupeKey: `udhaar:${customer.id}`,
        productId: null,
        batchId: null,
        customerId: customer.id,
        payload: {
          title: `Overdue Udhaar: ${customer.displayName}`,
          displayName: customer.displayName,
          phone: customer.phone ?? null,
          preferredLang: customer.preferredLang,
          balancePaise: customer.balancePaise,
          creditLimitPaise: customer.creditLimitPaise,
          oldestDueDate: customer.oldestDueDate ?? null,
          riskTier: customer.riskTier
        }
      });
    }
  }

  if (actionsToInsert.length === 0) {
    return 0;
  }

  const inserted = await tx
    .insert(dailyCopilotActions)
    .values(actionsToInsert)
    .onConflictDoNothing({
      target: [
        dailyCopilotActions.shopId,
        dailyCopilotActions.runDate,
        dailyCopilotActions.actionType,
        dailyCopilotActions.dedupeKey
      ]
    })
    .returning({ id: dailyCopilotActions.id });

  return inserted.length;
}

export async function prepareEodSnapshotForShop(
  tx: VoiceKhataTx,
  shopId: string,
  businessDate: string
): Promise<{
  businessDate: string;
  expectedCashPaise: number;
  upiTotalPaise: number;
  nextBusinessDate: string;
}> {
  const currentRegister = await getOrOpenDailyRegister(tx, shopId, businessDate);
  const { expectedCashPaise, upiTotalPaise } = await computeLiveRegisterTotals(
    tx,
    shopId,
    businessDate,
    currentRegister.openingFloatPaise
  );

  // Refresh live snapshot totals on OPEN registers without closing them prematurely
  if (currentRegister.status === "OPEN") {
    await tx
      .update(dailyCashRegisters)
      .set({
        expectedCashPaise,
        upiTotalPaise
      })
      .where(eq(dailyCashRegisters.id, currentRegister.id));
  }

  // Ensure next business date register is ready with shop's opening float
  const nextBusinessDate = addDaysIso(businessDate, 1);
  await getOrOpenDailyRegister(tx, shopId, nextBusinessDate);

  return {
    businessDate,
    expectedCashPaise,
    upiTotalPaise,
    nextBusinessDate
  };
}
