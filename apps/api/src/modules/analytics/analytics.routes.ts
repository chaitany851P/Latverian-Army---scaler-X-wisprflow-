import { dailyCashRegisters, withShopTx, type DbHandle } from "@voicekhata/db";
import {
  AnalyticsRangeSchema,
  AnalyticsResponseSchema,
  formatBaseQty,
  type AnalyticsRange,
  type CashRegisterSummary
} from "@voicekhata/shared";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import { addDaysIso, computeLiveRegisterTotals, computeShopBusinessDate } from "../../lib/shop-math.js";

export interface AnalyticsRoutesDeps {
  dbHandle: DbHandle | null;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
  if (!DATE_REGEX.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function resolveRangeDates(
  range: AnalyticsRange,
  today: string,
  fromParam?: string,
  toParam?: string
): { fromDate: string; toDate: string; groupByMonth: boolean } {
  if (range === "today") {
    return { fromDate: today, toDate: today, groupByMonth: false };
  }
  if (range === "yesterday") {
    const y = addDaysIso(today, -1);
    return { fromDate: y, toDate: y, groupByMonth: false };
  }
  if (range === "week") {
    return { fromDate: addDaysIso(today, -6), toDate: today, groupByMonth: false };
  }
  if (range === "month") {
    return { fromDate: `${today.slice(0, 7)}-01`, toDate: today, groupByMonth: false };
  }
  if (range === "month_wise") {
    const year = Number(today.slice(0, 4));
    return { fromDate: `${year}-01-01`, toDate: today, groupByMonth: true };
  }
  if (range === "year_wise") {
    const year = Number(today.slice(0, 4)) - 2;
    return { fromDate: `${year}-01-01`, toDate: today, groupByMonth: true };
  }
  const fromDate = fromParam && isValidIsoCalendarDate(fromParam) ? fromParam : addDaysIso(today, -29);
  const toDate = toParam && isValidIsoCalendarDate(toParam) ? toParam : today;
  return { fromDate: fromDate <= toDate ? fromDate : toDate, toDate, groupByMonth: false };
}

export async function registerAnalyticsRoutes(app: FastifyInstance, deps: AnalyticsRoutesDeps): Promise<void> {
  app.get(
    "/api/v1/analytics",
    {
      schema: {
        tags: ["Analytics"],
        summary: "Dynamic store analytics, revenue vs expenses vs profit, stock valuation, and velocity tables"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;

      const q = request.query as { range?: string; from?: string; to?: string };
      const parsedRange = AnalyticsRangeSchema.safeParse(q.range ?? "month");
      const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "month";

      const payload = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const today = await computeShopBusinessDate(tx, auth.shopId);
        const { fromDate, toDate, groupByMonth } = resolveRangeDates(range, today, q.from, q.to);
        const shopId = auth.shopId;

        const salesRes = await tx.execute(sql`
          SELECT
            COALESCE(SUM(total_paise), 0)::bigint AS total_sales,
            COALESCE(SUM(GREATEST(cash_paid_paise - change_returned_paise, 0)), 0)::bigint AS cash_sales,
            COALESCE(SUM(upi_paid_paise), 0)::bigint AS upi_sales,
            COALESCE(SUM(udhaar_paise), 0)::bigint AS udhaar_sales,
            COUNT(*)::int AS tx_count
          FROM invoices
          WHERE shop_id = ${shopId}::uuid
            AND status <> 'VOIDED'
            AND business_date BETWEEN ${fromDate}::date AND ${toDate}::date
        `);
        const sRow = salesRes.rows[0] as Record<string, unknown> | undefined;
        const totalSalesPaise = Number(sRow?.["total_sales"] ?? 0);
        const cashSalesPaise = Number(sRow?.["cash_sales"] ?? 0);
        const upiSalesPaise = Number(sRow?.["upi_sales"] ?? 0);
        const udhaarSalesPaise = Number(sRow?.["udhaar_sales"] ?? 0);
        const transactionCount = Number(sRow?.["tx_count"] ?? 0);

        const cogsRes = await tx.execute(sql`
          SELECT COALESCE(SUM(
            ROUND((COALESCE(NULLIF(ii.cost_price_paise_snapshot, 0), p.cost_price_paise, 0)::numeric * (ii.qty_base - ii.qty_returned_base)) / GREATEST(ii.price_unit_base_qty, 1))
          ), 0)::bigint AS cogs_paise
          FROM invoice_items ii
          INNER JOIN invoices i ON i.shop_id = ii.shop_id AND i.id = ii.invoice_id
          LEFT JOIN products p ON p.shop_id = ii.shop_id AND p.id = ii.product_id
          WHERE ii.shop_id = ${shopId}::uuid
            AND i.status <> 'VOIDED'
            AND i.business_date BETWEEN ${fromDate}::date AND ${toDate}::date
        `);
        const cogsPaise = Math.max(0, Number((cogsRes.rows[0] as { cogs_paise?: number | string } | undefined)?.cogs_paise ?? 0));

        const purchaseRes = await tx.execute(sql`
          SELECT COALESCE(SUM(total_paise), 0)::bigint AS total_purchases
          FROM purchase_receipts
          WHERE shop_id = ${shopId}::uuid
            AND status = 'COMMITTED'
            AND purchase_date BETWEEN ${fromDate}::date AND ${toDate}::date
        `);
        const totalPurchasesPaise = Number((purchaseRes.rows[0] as { total_purchases?: number | string } | undefined)?.total_purchases ?? 0);

        const expenseRes = await tx.execute(sql`
          SELECT COALESCE(SUM(amount_paise), 0)::bigint AS total_expenses
          FROM cash_expenses
          WHERE shop_id = ${shopId}::uuid
            AND status = 'COMMITTED'
            AND expense_date BETWEEN ${fromDate}::date AND ${toDate}::date
        `);
        const totalExpensesPaise = Number((expenseRes.rows[0] as { total_expenses?: number | string } | undefined)?.total_expenses ?? 0);

        const valuationRes = await tx.execute(sql`
          SELECT
            COALESCE(SUM(
              ROUND((
                CASE WHEN p.sku_type = 'packed' THEN COALESCE(b.qty, 0) ELSE COALESCE(lb.qty_remaining_base, 0) END
                * p.cost_price_paise::numeric
              ) / GREATEST(p.sell_unit_base_qty, 1))
            ), 0)::bigint AS val_cost,
            COALESCE(SUM(
              ROUND((
                CASE WHEN p.sku_type = 'packed' THEN COALESCE(b.qty, 0) ELSE COALESCE(lb.qty_remaining_base, 0) END
                * p.sell_price_paise::numeric
              ) / GREATEST(p.sell_unit_base_qty, 1))
            ), 0)::bigint AS val_mrp
          FROM products p
          LEFT JOIN (
            SELECT shop_id, product_id, SUM(qty_remaining_base)::bigint AS qty
            FROM inventory_batches
            WHERE shop_id = ${shopId}::uuid AND status = 'ACTIVE' AND qty_remaining_base > 0
            GROUP BY shop_id, product_id
          ) b ON b.shop_id = p.shop_id AND b.product_id = p.id
          LEFT JOIN loose_bins lb ON lb.shop_id = p.shop_id AND lb.product_id = p.id
          WHERE p.shop_id = ${shopId}::uuid AND p.is_active = true
        `);
        const valRow = valuationRes.rows[0] as { val_cost?: number | string; val_mrp?: number | string } | undefined;
        const stockValuationCostPaise = Math.max(0, Number(valRow?.val_cost ?? 0));
        const stockValuationMrpPaise = Math.max(0, Number(valRow?.val_mrp ?? 0));

        const grossProfitPaise = totalSalesPaise - cogsPaise;
        const netProfitPaise = grossProfitPaise - totalExpensesPaise;

        // Trend buckets
        const bucketFormat = range === "year_wise" ? "YYYY" : groupByMonth ? "YYYY-MM" : "YYYY-MM-DD";
        const trendRes = await tx.execute(sql`
          WITH days AS (
            SELECT to_char(i.business_date, ${bucketFormat}) AS key,
              SUM(ROUND(ii.line_total_paise::numeric * (ii.qty_base - ii.qty_returned_base) / GREATEST(ii.qty_base, 1)))::bigint AS sales,
              COUNT(DISTINCT i.id)::int AS tx_count
            FROM invoices i
            INNER JOIN invoice_items ii ON ii.shop_id = i.shop_id AND ii.invoice_id = i.id
            WHERE i.shop_id = ${shopId}::uuid AND i.status <> 'VOIDED' AND i.business_date BETWEEN ${fromDate}::date AND ${toDate}::date
            GROUP BY key
          ),
          purch AS (
            SELECT to_char(pr.purchase_date, ${bucketFormat}) AS key,
              SUM(pr.total_paise)::bigint AS purchases
            FROM purchase_receipts pr
            WHERE pr.shop_id = ${shopId}::uuid AND pr.status = 'COMMITTED' AND pr.purchase_date BETWEEN ${fromDate}::date AND ${toDate}::date
            GROUP BY key
          ),
          exp AS (
            SELECT to_char(ce.expense_date, ${bucketFormat}) AS key,
              SUM(ce.amount_paise)::bigint AS expenses
            FROM cash_expenses ce
            WHERE ce.shop_id = ${shopId}::uuid AND ce.status = 'COMMITTED' AND ce.expense_date BETWEEN ${fromDate}::date AND ${toDate}::date
            GROUP BY key
          ),
          cogs AS (
            SELECT to_char(i.business_date, ${bucketFormat}) AS key,
              SUM(ROUND((COALESCE(NULLIF(ii.cost_price_paise_snapshot, 0), p.cost_price_paise, 0)::numeric * (ii.qty_base - ii.qty_returned_base)) / GREATEST(ii.price_unit_base_qty, 1)))::bigint AS cogs
            FROM invoice_items ii
            INNER JOIN invoices i ON i.shop_id = ii.shop_id AND i.id = ii.invoice_id
            LEFT JOIN products p ON p.shop_id = ii.shop_id AND p.id = ii.product_id
            WHERE ii.shop_id = ${shopId}::uuid AND i.status <> 'VOIDED' AND i.business_date BETWEEN ${fromDate}::date AND ${toDate}::date
            GROUP BY key
          ),
          keys AS (
            SELECT key FROM days UNION SELECT key FROM purch UNION SELECT key FROM exp
          )
          SELECT
            k.key,
            COALESCE(d.sales, 0)::bigint AS sales,
            COALESCE(p.purchases, 0)::bigint AS purchases,
            COALESCE(e.expenses, 0)::bigint AS expenses,
            COALESCE(c.cogs, 0)::bigint AS cogs,
            COALESCE(d.tx_count, 0)::int AS tx_count
          FROM keys k
          LEFT JOIN days d ON d.key = k.key
          LEFT JOIN purch p ON p.key = k.key
          LEFT JOIN exp e ON e.key = k.key
          LEFT JOIN cogs c ON c.key = k.key
          ORDER BY k.key ASC
        `);

        const trendSeries = (trendRes.rows as Array<Record<string, unknown>>).map((row) => {
          const sales = Number(row["sales"] ?? 0);
          const purchases = Number(row["purchases"] ?? 0);
          const expenses = Number(row["expenses"] ?? 0);
          const bucketCogs = Number(row["cogs"] ?? 0);
          const gp = sales - bucketCogs;
          const np = gp - expenses;
          return {
            label: String(row["key"]),
            dateKey: String(row["key"]),
            salesPaise: sales,
            purchasesPaise: purchases,
            expensesPaise: expenses,
            grossProfitPaise: gp,
            netProfitPaise: np,
            gallaPaise: sales - expenses,
            txCount: Number(row["tx_count"] ?? 0)
          };
        });

        // Best-selling, slow-moving, dead-stock
        const productPerfRes = await tx.execute(sql`
          SELECT
            p.id,
            p.canonical_name,
            p.base_unit,
            p.sell_unit_name,
            p.sell_unit_base_qty,
            p.cost_price_paise,
            CASE WHEN p.sku_type = 'packed' THEN COALESCE(b.qty, 0) ELSE COALESCE(lb.qty_remaining_base, 0) END::bigint AS avail_base,
            COALESCE(s.sold_base, 0)::bigint AS sold_base,
            COALESCE(s.revenue_paise, 0)::bigint AS revenue_paise,
            COALESCE(s.cogs_paise, 0)::bigint AS cogs_paise
          FROM products p
          LEFT JOIN (
            SELECT shop_id, product_id, SUM(qty_remaining_base)::bigint AS qty
            FROM inventory_batches
            WHERE shop_id = ${shopId}::uuid AND status = 'ACTIVE' AND qty_remaining_base > 0
            GROUP BY shop_id, product_id
          ) b ON b.shop_id = p.shop_id AND b.product_id = p.id
          LEFT JOIN loose_bins lb ON lb.shop_id = p.shop_id AND lb.product_id = p.id
          LEFT JOIN (
            SELECT
              ii.product_id,
              SUM(ii.qty_base - ii.qty_returned_base)::bigint AS sold_base,
              SUM(ROUND(ii.line_total_paise::numeric * (ii.qty_base - ii.qty_returned_base) / GREATEST(ii.qty_base, 1)))::bigint AS revenue_paise,
              SUM(ROUND((COALESCE(NULLIF(ii.cost_price_paise_snapshot, 0), prod.cost_price_paise, 0)::numeric * (ii.qty_base - ii.qty_returned_base)) / GREATEST(ii.price_unit_base_qty, 1)))::bigint AS cogs_paise
            FROM invoice_items ii
            INNER JOIN invoices i ON i.shop_id = ii.shop_id AND i.id = ii.invoice_id
            LEFT JOIN products prod ON prod.shop_id = ii.shop_id AND prod.id = ii.product_id
            WHERE ii.shop_id = ${shopId}::uuid AND i.status <> 'VOIDED' AND i.business_date BETWEEN ${fromDate}::date AND ${toDate}::date
            GROUP BY ii.product_id
          ) s ON s.product_id = p.id
          WHERE p.shop_id = ${shopId}::uuid AND p.is_active = true
        `);

        const perfRows = productPerfRes.rows as Array<Record<string, unknown>>;
        const parsedPerf = perfRows.map((r) => {
          const baseUnit = (r["base_unit"] === "g" || r["base_unit"] === "ml" ? r["base_unit"] : "pcs") as "g" | "ml" | "pcs";
          const sellUnitName = String(r["sell_unit_name"]);
          const sellUnitBaseQty = Math.max(1, Number(r["sell_unit_base_qty"] ?? 1));
          const costPaise = Number(r["cost_price_paise"] ?? 0);
          const availBase = Number(r["avail_base"] ?? 0);
          const soldBase = Number(r["sold_base"] ?? 0);
          const revenuePaise = Number(r["revenue_paise"] ?? 0);
          const itemCogs = Number(r["cogs_paise"] ?? 0);
          const lockedCapitalPaise = Math.max(0, Math.round((availBase * costPaise) / sellUnitBaseQty));
          return {
            productId: String(r["id"]),
            canonicalName: String(r["canonical_name"]),
            soldBase,
            availBase,
            qtySoldFormatted: formatBaseQty(soldBase, baseUnit, sellUnitName, sellUnitBaseQty),
            availableFormatted: formatBaseQty(availBase, baseUnit, sellUnitName, sellUnitBaseQty),
            revenuePaise,
            profitPaise: revenuePaise - itemCogs,
            lockedCapitalPaise
          };
        });

        const bestSelling = [...parsedPerf]
          .filter((p) => p.soldBase > 0)
          .sort((a, b) => b.revenuePaise - a.revenuePaise)
          .slice(0, 8)
          .map(({ productId, canonicalName, qtySoldFormatted, revenuePaise, profitPaise }) => ({
            productId,
            canonicalName,
            qtySoldFormatted,
            revenuePaise,
            profitPaise
          }));

        const deadStock = [...parsedPerf]
          .filter((p) => p.soldBase === 0 && p.availBase > 0)
          .sort((a, b) => b.lockedCapitalPaise - a.lockedCapitalPaise)
          .slice(0, 8)
          .map(({ productId, canonicalName, availableFormatted, lockedCapitalPaise }) => ({
            productId,
            canonicalName,
            availableFormatted,
            lockedCapitalPaise
          }));

        const slowMoving = [...parsedPerf]
          .filter((p) => p.soldBase > 0 && p.availBase > 0)
          .sort((a, b) => a.revenuePaise - b.revenuePaise)
          .slice(0, 8)
          .map(({ productId, canonicalName, qtySoldFormatted, availableFormatted, lockedCapitalPaise }) => ({
            productId,
            canonicalName,
            qtySoldFormatted,
            availableFormatted,
            lockedCapitalPaise
          }));

        // Daily Galla Registers within range
        const regRows = await tx
          .select()
          .from(dailyCashRegisters)
          .where(
            and(
              eq(dailyCashRegisters.shopId, shopId),
              gte(dailyCashRegisters.businessDate, fromDate),
              lte(dailyCashRegisters.businessDate, toDate)
            )
          )
          .orderBy(desc(dailyCashRegisters.businessDate))
          .limit(366);

        const dailyGallaRecords: CashRegisterSummary[] = [];
        let gallaCollectionPaise = 0;
        for (const r of regRows) {
          const totals =
            r.status === "CLOSED" && r.expectedCashPaise !== null && r.upiTotalPaise !== null
              ? { expectedCashPaise: Number(r.expectedCashPaise), upiTotalPaise: Number(r.upiTotalPaise) }
              : await computeLiveRegisterTotals(tx, shopId, r.businessDate, Number(r.openingFloatPaise));
          gallaCollectionPaise += totals.expectedCashPaise + totals.upiTotalPaise - Number(r.openingFloatPaise);
          dailyGallaRecords.push({
            id: r.id,
            businessDate: r.businessDate,
            openingFloatPaise: Number(r.openingFloatPaise),
            expectedCashPaise: totals.expectedCashPaise,
            actualCashPaise: r.actualCashPaise !== null ? Number(r.actualCashPaise) : null,
            variancePaise: r.variancePaise !== null ? Number(r.variancePaise) : null,
            upiTotalPaise: totals.upiTotalPaise,
            status: r.status === "CLOSED" ? "CLOSED" : "OPEN"
          });
        }

        return AnalyticsResponseSchema.parse({
          range,
          fromDate,
          toDate,
          kpis: {
            totalSalesPaise,
            cashSalesPaise,
            upiSalesPaise,
            udhaarSalesPaise,
            totalPurchasesPaise,
            totalExpensesPaise,
            cogsPaise,
            grossProfitPaise,
            netProfitPaise,
            transactionCount,
            stockValuationCostPaise,
            stockValuationMrpPaise,
            gallaCollectionPaise
          },
          trendSeries,
          bestSelling,
          slowMoving,
          deadStock,
          dailyGallaRecords
        });
      });

      return reply.status(200).send(payload);
    }
  );
}
