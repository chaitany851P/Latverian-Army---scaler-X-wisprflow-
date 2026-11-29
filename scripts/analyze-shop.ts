import { createDb, shops, withShopTx, withSystemScope } from "@voicekhata/db";
import { formatPaiseAsRupees } from "@voicekhata/shared";
import { eq, sql } from "drizzle-orm";

async function main(): Promise<void> {
  const dbUrl =
    process.env["DATABASE_URL"] ??
    "postgresql://voicekhata:change_me_local_dev@localhost:5432/voicekhata";
  const shopIdArg = process.argv.find((a) => a.startsWith("--shop="))?.slice("--shop=".length);
  const jsonOutput = process.argv.includes("--json");

  const { db, pool } = createDb(dbUrl);
  try {
    const targetShop = await withSystemScope(db, async (tx) => {
      const rows = shopIdArg
        ? await tx.select().from(shops).where(eq(shops.id, shopIdArg)).limit(1)
        : await tx.select().from(shops).limit(1);
      return rows[0] ?? null;
    });

    if (!targetShop) {
      console.log(JSON.stringify({ status: "no_shops_onboarded" }, null, 2));
      return;
    }

    const report = await withShopTx(db, targetShop.id, async (tx) => {
      const todayRes = await tx.execute<{ d: string }>(
        sql`SELECT (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM shops WHERE id = ${targetShop.id}), 'Asia/Kolkata'))::date::text AS d`
      );
      const businessDate = todayRes.rows[0]?.d ?? new Date().toISOString().slice(0, 10);

      const eodRes = await tx.execute<{
        opening_float: string;
        cash_sales: string;
        jama_cash: string;
        cash_expenses: string;
        cash_purchases: string;
        cash_supplier_pay: string;
        cash_void_refunds: string;
      }>(sql`
        SELECT
          COALESCE((SELECT opening_float_paise FROM daily_cash_registers WHERE shop_id = ${targetShop.id} AND business_date = ${businessDate}::date LIMIT 1), ${targetShop.openingCashPaise})::text AS opening_float,
          COALESCE((SELECT SUM(cash_paid_paise - change_returned_paise) FROM invoices WHERE shop_id = ${targetShop.id} AND business_date = ${businessDate}::date), 0)::text AS cash_sales,
          COALESCE((SELECT SUM(amount_paise) FROM ledger_entries WHERE shop_id = ${targetShop.id} AND entry_date = ${businessDate}::date AND entry_type = 'CASH_IN' AND invoice_id IS NULL), 0)::text AS jama_cash,
          COALESCE((SELECT SUM(amount_paise) FROM cash_expenses WHERE shop_id = ${targetShop.id} AND expense_date = ${businessDate}::date AND payment_mode = 'CASH' AND status = 'COMMITTED'), 0)::text AS cash_expenses,
          COALESCE((SELECT SUM(cash_paid_paise) FROM purchase_receipts WHERE shop_id = ${targetShop.id} AND purchase_date = ${businessDate}::date AND status = 'COMMITTED'), 0)::text AS cash_purchases,
          COALESCE((SELECT SUM(amount_paise) FROM ledger_entries WHERE shop_id = ${targetShop.id} AND entry_date = ${businessDate}::date AND entry_type = 'SUPPLIER_PAY' AND payment_mode = 'CASH' AND purchase_receipt_id IS NULL), 0)::text AS cash_supplier_pay,
          (
            COALESCE((
              SELECT SUM(COALESCE((ir.response_body->>'refundCashPaise')::bigint, 0))
              FROM idempotency_records ir
              WHERE ir.shop_id = ${targetShop.id}
                AND ir.status = 'COMMITTED'
                AND ir.intent IN ('VOID', 'RETURN')
                AND ir.response_body->>'businessDate' = ${businessDate}
            ), 0)
            + COALESCE((
              SELECT SUM(i.void_refund_cash_paise)
              FROM invoices i
              WHERE i.shop_id = ${targetShop.id}
                AND i.void_business_date = ${businessDate}::date
                AND i.status = 'VOIDED'
                AND NOT EXISTS (
                  SELECT 1 FROM idempotency_records ir
                  WHERE ir.shop_id = i.shop_id
                    AND ir.status = 'COMMITTED'
                    AND ir.intent IN ('VOID', 'RETURN')
                    AND ir.target_id = i.id
                )
            ), 0)
          )::text AS cash_void_refunds
      `);

      const r = eodRes.rows[0];
      const expectedCashPaise =
        Number(r?.opening_float ?? 0) +
        Number(r?.cash_sales ?? 0) +
        Number(r?.jama_cash ?? 0) -
        Number(r?.cash_expenses ?? 0) -
        Number(r?.cash_purchases ?? 0) -
        Number(r?.cash_supplier_pay ?? 0) -
        Number(r?.cash_void_refunds ?? 0);

      const expiryRes = await tx.execute<{
        canonical_name: string;
        qty_remaining_base: number;
        expiry_date: string;
      }>(sql`
        SELECT p.canonical_name, b.qty_remaining_base, b.expiry_date::text
        FROM inventory_batches b
        JOIN products p ON p.shop_id = b.shop_id AND p.id = b.product_id
        WHERE b.shop_id = ${targetShop.id}
          AND b.status = 'ACTIVE'
          AND b.qty_remaining_base > 0
          AND b.expiry_date IS NOT NULL
          AND b.expiry_date <= (${businessDate}::date + (${targetShop.expiryAlertDays} * INTERVAL '1 day'))
        ORDER BY b.expiry_date ASC
      `);

      const deadStockRes = await tx.execute<{
        canonical_name: string;
        qty_base: string;
        locked_paise: string;
      }>(sql`
        WITH stock_now AS (
          SELECT
            p.id,
            p.canonical_name,
            p.sell_unit_base_qty,
            p.cost_price_paise,
            COALESCE((SELECT SUM(b.qty_remaining_base) FROM inventory_batches b WHERE b.shop_id = p.shop_id AND b.product_id = p.id AND b.status = 'ACTIVE'), 0)
            + COALESCE((SELECT lb.qty_remaining_base FROM loose_bins lb WHERE lb.shop_id = p.shop_id AND lb.product_id = p.id), 0) AS qty_base,
            (
              EXISTS (
                SELECT 1 FROM inventory_batches b
                WHERE b.shop_id = p.shop_id AND b.product_id = p.id AND b.status = 'ACTIVE' AND b.qty_remaining_base > 0
                  AND b.received_at <= NOW() - INTERVAL '30 days'
              )
              OR EXISTS (
                SELECT 1 FROM loose_bins lb
                WHERE lb.shop_id = p.shop_id AND lb.product_id = p.id AND lb.qty_remaining_base > 0
                  AND COALESCE(lb.last_restocked_at, lb.bin_last_emptied_at) <= NOW() - INTERVAL '30 days'
              )
            ) AS has_aged_stock_30d
          FROM products p
          WHERE p.shop_id = ${targetShop.id}
            AND p.is_active = true
            AND NOT (p.is_seasonal = true AND p.seasonal_snoozed_until IS NOT NULL AND p.seasonal_snoozed_until >= ${businessDate}::date)
        )
        SELECT
          s.canonical_name,
          s.qty_base::text AS qty_base,
          ROUND((s.qty_base * s.cost_price_paise)::numeric / GREATEST(1, s.sell_unit_base_qty))::bigint::text AS locked_paise
        FROM stock_now s
        WHERE s.qty_base > 0
          AND s.has_aged_stock_30d = true
          AND NOT EXISTS (
            SELECT 1 FROM stock_movements sm
            WHERE sm.shop_id = ${targetShop.id}
              AND sm.product_id = s.id
              AND sm.movement_type = 'SALE_OUT'
              AND sm.created_at >= NOW() - INTERVAL '30 days'
          )
        ORDER BY locked_paise DESC
      `);

      const totalDeadCapitalPaise = deadStockRes.rows.reduce(
        (acc, row) => acc + Number(row.locked_paise),
        0
      );

      return {
        shop: { id: targetShop.id, name: targetShop.name, preset: targetShop.presetType },
        businessDate,
        expectedCashPaise,
        expectedCashRupees: formatPaiseAsRupees(expectedCashPaise),
        nearExpiryBatches: expiryRes.rows,
        deadStockCount: deadStockRes.rows.length,
        totalDeadCapitalPaise,
        totalDeadCapitalRupees: formatPaiseAsRupees(totalDeadCapitalPaise),
        deadStockItems: deadStockRes.rows
      };
    });

    if (jsonOutput) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    console.log(`=== VoiceKhata Local Analysis Report (${report.shop.name}) ===`);
    console.log(`Business Date     : ${report.businessDate}`);
    console.log(`Expected Cash     : ₹${report.expectedCashRupees}`);
    console.log(`Near-Expiry Lots  : ${report.nearExpiryBatches.length}`);
    console.log(`Dead-Stock SKUs   : ${report.deadStockCount} (Locked ₹${report.totalDeadCapitalRupees})`);
  } finally {
    await pool.end();
  }
}

await main();
