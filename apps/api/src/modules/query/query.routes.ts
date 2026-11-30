import { products, shops, withShopTx, type DbHandle } from "@voicekhata/db";
import {
  formatPaiseAsRupees,
  LocaleCodeSchema,
  QueryAskRequestSchema,
  QueryAskResponseSchema,
  transliterateIndicToLatin,
  type LocaleCode,
  type QueryAskResponse
} from "@voicekhata/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  ApiHttpError,
  computeCustomerRiskSummaries,
  computeShopBusinessDate,
  getOrOpenDailyRegister,
  sendApiError
} from "../../lib/shop-math.js";
import type { UnifiedAiService } from "../ai/ai-service.js";

export interface QueryRoutesDeps {
  dbHandle: DbHandle | null;
  aiService?: UnifiedAiService;
}

export async function registerQueryRoutes(app: FastifyInstance, deps: QueryRoutesDeps): Promise<void> {
  app.post(
    "/api/v1/query/ask",
    {
      schema: {
        tags: ["Query"],
        summary: "Execute parameterized read-only Voice Q&A templates (Bol ke Poocho) with TTS privacy suppression"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const parsed = QueryAskRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid query ask request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const shopId = auth.shopId;

      try {
        const response: QueryAskResponse = await withShopTx(
          deps.dbHandle.db,
          shopId,
          async (tx) => {
            const businessDate = await computeShopBusinessDate(tx, shopId);

            switch (data.queryId) {
              case "EOD_CASH_SUMMARY": {
                const register = await getOrOpenDailyRegister(tx, shopId, businessDate);
                return QueryAskResponseSchema.parse({
                  queryId: "EOD_CASH_SUMMARY",
                  title: "Today's Galla Cash & UPI Summary",
                  summaryText: `Expected drawer cash: ₹${formatPaiseAsRupees(register.expectedCashPaise)} (Opening ₹${formatPaiseAsRupees(register.openingFloatPaise)}, UPI ₹${formatPaiseAsRupees(register.upiTotalPaise)}).`,
                  suppressTts: true,
                  totalPaise: register.expectedCashPaise,
                  rows: [
                    {
                      businessDate: register.businessDate,
                      openingFloatPaise: register.openingFloatPaise,
                      expectedCashPaise: register.expectedCashPaise,
                      upiTotalPaise: register.upiTotalPaise,
                      status: register.status
                    }
                  ]
                });
              }

              case "CUSTOMER_BALANCE": {
                const summaryMap = await computeCustomerRiskSummaries(tx, shopId, businessDate);
                let matchedCustomers = Array.from(summaryMap.values());

                if (data.customerId) {
                  const found = summaryMap.get(data.customerId);
                  if (!found) {
                    throw new ApiHttpError(
                      404,
                      "CUSTOMER_NOT_FOUND",
                      `Customer ${data.customerId} not found in this shop`
                    );
                  }
                  matchedCustomers = [found];
                } else if (data.customerQuery?.trim()) {
                  const normQuery = transliterateIndicToLatin(data.customerQuery);
                  if (!normQuery) {
                    matchedCustomers = [];
                  } else {
                    const custMatchRes = await tx.execute(sql`
                      SELECT
                        c.id,
                        MAX(GREATEST(
                          word_similarity(COALESCE(ca.alias_normalized, c.display_name_normalized), ${normQuery}),
                          word_similarity(c.display_name_normalized, ${normQuery})
                        )) AS score
                      FROM customers c
                      LEFT JOIN customer_aliases ca
                        ON ca.shop_id = c.shop_id AND ca.customer_id = c.id
                      WHERE c.shop_id = ${shopId}::uuid
                        AND c.is_active = true
                      GROUP BY c.id
                      HAVING MAX(GREATEST(
                        word_similarity(COALESCE(ca.alias_normalized, c.display_name_normalized), ${normQuery}),
                        word_similarity(c.display_name_normalized, ${normQuery})
                      )) >= 0.2
                      ORDER BY score DESC
                      LIMIT 5
                    `);

                    const matchedIds = (
                      custMatchRes.rows as Array<{ id: string }>
                    ).map((r) => r.id);
                    matchedCustomers = matchedIds
                      .map((id) => summaryMap.get(id))
                      .filter((c): c is NonNullable<typeof c> => c !== undefined);
                  }
                } else {
                  matchedCustomers = matchedCustomers
                    .filter((c) => c.balancePaise > 0)
                    .sort((a, b) => b.balancePaise - a.balancePaise)
                    .slice(0, 10);
                }

                const primary = matchedCustomers[0];
                if (!primary) {
                  return QueryAskResponseSchema.parse({
                    queryId: "CUSTOMER_BALANCE",
                    title: "Customer Khata Balance",
                    summaryText: "No matching customer balance found.",
                    suppressTts: false,
                    totalPaise: 0,
                    rows: []
                  });
                }

                const suppressTts = matchedCustomers.some((c) => c.riskTier === "RED");
                const totalPaise =
                  data.customerId || data.customerQuery?.trim()
                    ? primary.balancePaise
                    : matchedCustomers.reduce((sum, c) => sum + c.balancePaise, 0);

                const summaryText =
                  matchedCustomers.length === 1
                    ? `${primary.displayName} balance: ₹${formatPaiseAsRupees(primary.balancePaise)} (${primary.riskTier}${primary.oldestDueDate ? `, oldest due ${primary.oldestDueDate}` : ""}).`
                    : `${matchedCustomers.length} matching accounts; top: ${primary.displayName} ₹${formatPaiseAsRupees(primary.balancePaise)} (${primary.riskTier}).`;

                return QueryAskResponseSchema.parse({
                  queryId: "CUSTOMER_BALANCE",
                  title: "Customer Khata Balance",
                  summaryText,
                  suppressTts,
                  totalPaise,
                  rows: matchedCustomers.map((c) => ({
                    customerId: c.id,
                    displayName: c.displayName,
                    balancePaise: c.balancePaise,
                    riskTier: c.riskTier,
                    oldestDueDate: c.oldestDueDate ?? null,
                    creditLimitPaise: c.creditLimitPaise
                  }))
                });
              }

              case "EXPIRY_AT_RISK": {
                const [shopRow] = await tx
                  .select({ expiryAlertDays: shops.expiryAlertDays })
                  .from(shops)
                  .where(eq(shops.id, shopId))
                  .limit(1);
                const expiryAlertDays = shopRow ? Number(shopRow.expiryAlertDays) : 5;

                const batchRes = await tx.execute(sql`
                  SELECT
                    b.id AS batch_id,
                    b.product_id,
                    p.canonical_name,
                    b.batch_no,
                    b.qty_remaining_base,
                    p.sell_unit_name AS unit_label,
                    to_char(b.expiry_date, 'YYYY-MM-DD') AS expiry_date,
                    (b.expiry_date - ${businessDate}::date)::int AS days_left
                  FROM inventory_batches b
                  INNER JOIN products p
                    ON p.shop_id = b.shop_id AND p.id = b.product_id
                  WHERE b.shop_id = ${shopId}::uuid
                    AND b.status = 'ACTIVE'
                    AND b.qty_remaining_base > 0
                    AND b.expiry_date IS NOT NULL
                    AND p.is_active = true
                    AND (b.expiry_date - ${businessDate}::date) <= ${expiryAlertDays}
                  ORDER BY b.expiry_date ASC, b.received_at ASC
                `);

                const binRes = await tx.execute(sql`
                  SELECT
                    lb.id AS bin_id,
                    lb.product_id,
                    p.canonical_name,
                    lb.qty_remaining_base,
                    p.sell_unit_name AS unit_label,
                    COALESCE(p.freshness_window_days, 35)::int AS freshness_window_days,
                    GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - lb.bin_last_emptied_at)) / 86400))::int AS days_since_emptied
                  FROM loose_bins lb
                  INNER JOIN products p
                    ON p.shop_id = lb.shop_id AND p.id = lb.product_id
                  WHERE lb.shop_id = ${shopId}::uuid
                    AND p.is_active = true
                    AND p.sku_type = 'loose'
                    AND lb.qty_remaining_base > 0
                    AND FLOOR(EXTRACT(EPOCH FROM (now() - lb.bin_last_emptied_at)) / 86400) > COALESCE(p.freshness_window_days, 35)
                  ORDER BY days_since_emptied DESC
                `);

                const rows: QueryAskResponse["rows"] = [];

                for (const b of batchRes.rows as Array<{
                  batch_id: string;
                  product_id: string;
                  canonical_name: string;
                  batch_no: string | null;
                  qty_remaining_base: number | string;
                  unit_label: string;
                  expiry_date: string;
                  days_left: number | string;
                }>) {
                  const daysLeft = Number(b.days_left);
                  rows.push({
                    kind: "BATCH",
                    batchId: b.batch_id,
                    productId: b.product_id,
                    canonicalName: b.canonical_name,
                    batchNo: b.batch_no ?? null,
                    expiryDate: b.expiry_date,
                    daysLeft,
                    qtyRemainingBase: Number(b.qty_remaining_base),
                    unitLabel: b.unit_label,
                    severity: daysLeft < 0 ? "EXPIRED" : "CRITICAL_5D"
                  });
                }

                for (const lb of binRes.rows as Array<{
                  bin_id: string;
                  product_id: string;
                  canonical_name: string;
                  qty_remaining_base: number | string;
                  unit_label: string;
                  freshness_window_days: number | string;
                  days_since_emptied: number | string;
                }>) {
                  rows.push({
                    kind: "LOOSE_BIN",
                    binId: lb.bin_id,
                    productId: lb.product_id,
                    canonicalName: lb.canonical_name,
                    daysSinceEmptied: Number(lb.days_since_emptied),
                    freshnessWindowDays: Number(lb.freshness_window_days),
                    qtyRemainingBase: Number(lb.qty_remaining_base),
                    unitLabel: lb.unit_label,
                    severity: "STALE_BIN"
                  });
                }

                return QueryAskResponseSchema.parse({
                  queryId: "EXPIRY_AT_RISK",
                  title: "Expiry & Freshness Alerts",
                  summaryText:
                    rows.length === 0
                      ? "No batches expiring soon or stale loose bins."
                      : `${rows.length} item(s) need attention (${batchRes.rows.length} near-expiry batch(es), ${binRes.rows.length} stale loose bin(s)).`,
                  suppressTts: false,
                  rows
                });
              }

              case "DEAD_STOCK_CAPITAL": {
                const deadRes = await tx.execute(sql`
                  SELECT
                    p.id AS product_id,
                    p.canonical_name,
                    p.sell_unit_base_qty,
                    p.cost_price_paise,
                    CASE
                      WHEN p.sku_type = 'packed' THEN COALESCE(b.batch_qty, 0)
                      ELSE COALESCE(lb.qty_remaining_base, 0)
                    END::bigint AS available_qty_base,
                    COALESCE(sm.sale_30d_base, 0)::bigint AS sale_30d_base,
                    (
                      COALESCE(b.has_aged_batch, false)
                      OR COALESCE(lb.last_restocked_at <= now() - interval '30 days', false)
                      OR COALESCE(sm.has_aged_intake, false)
                    ) AS has_aged_stock_30d
                  FROM products p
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
                    AND NOT (
                      p.is_seasonal = true
                      AND p.seasonal_snoozed_until IS NOT NULL
                      AND p.seasonal_snoozed_until >= ${businessDate}::date
                    )
                  ORDER BY p.canonical_name ASC
                `);

                const rows: QueryAskResponse["rows"] = [];
                let totalDeadStockCapitalPaise = 0;

                for (const row of deadRes.rows as Array<{
                  product_id: string;
                  canonical_name: string;
                  sell_unit_base_qty: number | string;
                  cost_price_paise: number | string;
                  available_qty_base: number | string;
                  sale_30d_base: number | string;
                  has_aged_stock_30d: boolean;
                }>) {
                  const availableQtyBase = Number(row.available_qty_base);
                  const sale30d = Number(row.sale_30d_base);
                  if (availableQtyBase <= 0 || sale30d > 0 || !row.has_aged_stock_30d) {
                    continue;
                  }
                  const sellUnitBaseQty = Math.max(1, Number(row.sell_unit_base_qty));
                  const costPricePaise = Math.max(0, Number(row.cost_price_paise));
                  const lockedCapitalPaise = Math.round(
                    (availableQtyBase * costPricePaise) / sellUnitBaseQty
                  );
                  totalDeadStockCapitalPaise += lockedCapitalPaise;
                  rows.push({
                    productId: row.product_id,
                    canonicalName: row.canonical_name,
                    availableQtyBase,
                    sellUnitBaseQty,
                    costPricePaise,
                    lockedCapitalPaise
                  });
                }

                return QueryAskResponseSchema.parse({
                  queryId: "DEAD_STOCK_CAPITAL",
                  title: "Dead-Stock Locked Capital (30d)",
                  summaryText:
                    rows.length === 0
                      ? "No dead-stock capital locked in 30-day zero-sale items."
                      : `₹${formatPaiseAsRupees(totalDeadStockCapitalPaise)} locked across ${rows.length} slow-moving SKU(s).`,
                  suppressTts: true,
                  totalPaise: totalDeadStockCapitalPaise,
                  rows
                });
              }

              case "COST_MARGIN_WHISPER": {
                let matchedProducts: Array<{
                  id: string;
                  canonicalName: string;
                  sellUnitName: string;
                  sellPricePaise: number;
                  costPricePaise: number;
                }> = [];

                if (data.productId) {
                  const [byId] = await tx
                    .select({
                      id: products.id,
                      canonicalName: products.canonicalName,
                      sellUnitName: products.sellUnitName,
                      sellPricePaise: products.sellPricePaise,
                      costPricePaise: products.costPricePaise
                    })
                    .from(products)
                    .where(
                      and(
                        eq(products.shopId, shopId),
                        eq(products.id, data.productId),
                        eq(products.isActive, true)
                      )
                    )
                    .limit(1);
                  if (!byId) {
                    throw new ApiHttpError(
                      404,
                      "PRODUCT_NOT_FOUND",
                      `Product ${data.productId} not found in this shop`
                    );
                  }
                  matchedProducts = [
                    {
                      id: byId.id,
                      canonicalName: byId.canonicalName,
                      sellUnitName: byId.sellUnitName,
                      sellPricePaise: Number(byId.sellPricePaise),
                      costPricePaise: Number(byId.costPricePaise)
                    }
                  ];
                } else if (data.productQuery?.trim()) {
                  const normQuery = transliterateIndicToLatin(data.productQuery);
                  if (normQuery) {
                    const prodMatchRes = await tx.execute(sql`
                      SELECT
                        p.id,
                        p.canonical_name,
                        p.sell_unit_name,
                        p.sell_price_paise,
                        p.cost_price_paise,
                        MAX(GREATEST(
                          word_similarity(COALESCE(pa.alias_normalized, p.canonical_name_normalized), ${normQuery}),
                          word_similarity(p.canonical_name_normalized, ${normQuery})
                        )) AS score
                      FROM products p
                      LEFT JOIN product_aliases pa
                        ON pa.shop_id = p.shop_id AND pa.product_id = p.id
                      WHERE p.shop_id = ${shopId}::uuid
                        AND p.is_active = true
                      GROUP BY p.id
                      HAVING MAX(GREATEST(
                        word_similarity(COALESCE(pa.alias_normalized, p.canonical_name_normalized), ${normQuery}),
                        word_similarity(p.canonical_name_normalized, ${normQuery})
                      )) >= 0.2
                      ORDER BY score DESC
                      LIMIT 5
                    `);

                    matchedProducts = (
                      prodMatchRes.rows as Array<{
                        id: string;
                        canonical_name: string;
                        sell_unit_name: string;
                        sell_price_paise: number | string;
                        cost_price_paise: number | string;
                      }>
                    ).map((r) => ({
                      id: r.id,
                      canonicalName: r.canonical_name,
                      sellUnitName: r.sell_unit_name,
                      sellPricePaise: Number(r.sell_price_paise),
                      costPricePaise: Number(r.cost_price_paise)
                    }));
                  }
                } else {
                  const topRows = await tx
                    .select({
                      id: products.id,
                      canonicalName: products.canonicalName,
                      sellUnitName: products.sellUnitName,
                      sellPricePaise: products.sellPricePaise,
                      costPricePaise: products.costPricePaise
                    })
                    .from(products)
                    .where(and(eq(products.shopId, shopId), eq(products.isActive, true)))
                    .orderBy(desc(products.isFrequent), products.canonicalName)
                    .limit(5);

                  matchedProducts = topRows.map((r) => ({
                    id: r.id,
                    canonicalName: r.canonicalName,
                    sellUnitName: r.sellUnitName,
                    sellPricePaise: Number(r.sellPricePaise),
                    costPricePaise: Number(r.costPricePaise)
                  }));
                }

                const rows = matchedProducts.map((p) => {
                  const marginPaise = p.sellPricePaise - p.costPricePaise;
                  const marginPercent =
                    p.sellPricePaise > 0
                      ? Number(((marginPaise * 100) / p.sellPricePaise).toFixed(1))
                      : 0;
                  return {
                    productId: p.id,
                    canonicalName: p.canonicalName,
                    unitLabel: p.sellUnitName,
                    sellPricePaise: p.sellPricePaise,
                    costPricePaise: p.costPricePaise,
                    marginPaise,
                    marginPercent
                  };
                });

                const primary = rows[0];
                return QueryAskResponseSchema.parse({
                  queryId: "COST_MARGIN_WHISPER",
                  title: "Cost & Margin Whisper (Visual Only)",
                  summaryText: primary
                    ? `${primary.canonicalName}: Cost ₹${formatPaiseAsRupees(primary.costPricePaise)} / ${primary.unitLabel}, Sell ₹${formatPaiseAsRupees(primary.sellPricePaise)} (Margin ₹${formatPaiseAsRupees(primary.marginPaise)}, ${primary.marginPercent}%).`
                    : "No matching product found.",
                  suppressTts: true,
                  ...(primary ? { totalPaise: primary.costPricePaise } : {}),
                  rows
                });
              }
            }
          }
        );

        if (deps.aiService) {
          const langQuery = (request.query as { lang?: string }).lang ?? request.headers["accept-language"]?.slice(0, 2);
          const parsedLang = LocaleCodeSchema.safeParse(langQuery);
          const targetLang: LocaleCode = parsedLang.success ? parsedLang.data : "en";
          if (targetLang !== "en") {
            const tr = await deps.aiService.translateTexts({
              texts: [response.title, response.summaryText],
              targetLanguage: targetLang,
              contextDomain: "qa_query"
            });
            response.title = tr.translations[0] ?? response.title;
            response.summaryText = tr.translations[1] ?? response.summaryText;
          }
        }

        return reply.status(200).send(response);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );
}
