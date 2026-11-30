import {
  categories,
  inventoryBatches,
  ledgerEntries,
  looseBins,
  priceHistory,
  productAliases,
  products,
  productUnitPresets,
  purchaseItems,
  purchaseReceipts,
  shops,
  stockMovements,
  suppliers,
  withShopTx,
  type DbHandle,
  type ProductRow
} from "@voicekhata/db";
import {
  CreateCategoryRequestSchema,
  CreateProductRequestSchema,
  CreatePurchaseRequestSchema,
  inferUnitCategory,
  InventoryOverviewResponseSchema,
  ProductHistoryResponseSchema,
  PurchaseListResponseSchema,
  StockAdjustRequestSchema,
  ToggleSeasonalRequestSchema,
  transliterateIndicToLatin,
  UpdateProductMrpRequestSchema,
  UpdateProductRequestSchema,
  UpdatePurchaseRequestSchema,
  type BootstrapProduct,
  type InventoryOverviewResponse
} from "@voicekhata/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  acquireIdempotencyRecord,
  addDaysIso,
  ApiHttpError,
  completeIdempotencyRecord,
  computeShopBusinessDate,
  extractPgErrorCode,
  getOrOpenDailyRegister,
  hashRequestPayload,
  sendApiError
} from "../../lib/shop-math.js";

export interface InventoryRoutesDeps {
  dbHandle: DbHandle | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RawExpiryBatchRow {
  batch_id: string;
  product_id: string;
  canonical_name: string;
  batch_no: string | null;
  qty_remaining_base: number | string;
  unit_label: string;
  expiry_date: string;
  days_left: number | string;
}

interface RawLooseBinOverviewRow {
  bin_id: string;
  product_id: string;
  canonical_name: string;
  qty_remaining_base: number | string;
  freshness_window_days: number | string;
  days_since_emptied: number | string;
  bin_last_emptied_at: Date | string;
}

interface RawProductInventoryMetricsRow {
  product_id: string;
  canonical_name: string;
  sku_type: "packed" | "loose";
  unit_label: string;
  sell_unit_base_qty: number | string;
  conversion_factor_base: number | string;
  cost_price_paise: number | string;
  min_threshold_base: number | string;
  is_seasonal: boolean;
  seasonal_snoozed_until: string | null;
  lead_time_days: number | string;
  available_qty_base: number | string;
  sale_7d_base: number | string;
  sale_30d_base: number | string;
  has_aged_stock_30d: boolean;
}

export async function registerInventoryRoutes(
  app: FastifyInstance,
  deps: InventoryRoutesDeps
): Promise<void> {
  // Allow bodyless POSTs (e.g. /loose-bins/:productId/empty) even when Content-Type: application/json is set
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const raw = typeof body === "string" ? body.trim() : "";
    if (raw.length === 0) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch (err) {
      const parseErr = err instanceof Error ? err : new Error("Invalid JSON body");
      (parseErr as Error & { statusCode?: number }).statusCode = 400;
      done(parseErr, undefined);
    }
  });

  app.get(
    "/api/v1/inventory",
    {
      schema: {
        tags: ["Inventory"],
        summary:
          "Get FEFO expiry-at-risk batches, loose bin freshness, low-stock reorder, and dead stock capital"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const shopId = auth.shopId;

      try {
        const overview: InventoryOverviewResponse = await withShopTx(
          deps.dbHandle.db,
          shopId,
          async (tx) => {
            const [shopRow] = await tx
              .select({ expiryAlertDays: shops.expiryAlertDays })
              .from(shops)
              .where(eq(shops.id, shopId))
              .limit(1);

            if (!shopRow) {
              throw new ApiHttpError(404, "SHOP_NOT_FOUND", "Authenticated shop not found");
            }

            const businessDate = await computeShopBusinessDate(tx, shopId);
            const expiryAlertDays = Number(shopRow.expiryAlertDays);
            const watchWindowDays = Math.max(14, expiryAlertDays * 3);

            // 1. Packed batches expiry at risk
            const expiryRes = await tx.execute(sql`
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
                AND (b.expiry_date - ${businessDate}::date) <= ${watchWindowDays}
              ORDER BY b.expiry_date ASC, b.received_at ASC, b.id ASC
            `);

            const expiryAtRisk = (expiryRes.rows as unknown as RawExpiryBatchRow[]).map((row) => {
              const daysLeft = Number(row.days_left);
              const severity: "EXPIRED" | "CRITICAL_5D" | "WATCH" =
                daysLeft < 0
                  ? "EXPIRED"
                  : daysLeft <= expiryAlertDays
                    ? "CRITICAL_5D"
                    : "WATCH";
              return {
                batchId: row.batch_id,
                productId: row.product_id,
                canonicalName: row.canonical_name,
                batchNo: row.batch_no ?? null,
                qtyRemainingBase: Number(row.qty_remaining_base),
                unitLabel: row.unit_label,
                expiryDate: row.expiry_date,
                daysLeft,
                severity
              };
            });

            // 2. Loose bins freshness
            const binRes = await tx.execute(sql`
              SELECT
                lb.id AS bin_id,
                lb.product_id,
                p.canonical_name,
                lb.qty_remaining_base,
                COALESCE(p.freshness_window_days, 35)::int AS freshness_window_days,
                GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - lb.bin_last_emptied_at)) / 86400))::int AS days_since_emptied,
                lb.bin_last_emptied_at
              FROM loose_bins lb
              INNER JOIN products p
                ON p.shop_id = lb.shop_id AND p.id = lb.product_id
              WHERE lb.shop_id = ${shopId}::uuid
                AND p.is_active = true
                AND p.sku_type = 'loose'
              ORDER BY days_since_emptied DESC, p.canonical_name ASC
            `);

            const looseBinsOverview = (binRes.rows as unknown as RawLooseBinOverviewRow[]).map(
              (row) => {
                const freshnessWindowDays = Math.max(1, Number(row.freshness_window_days));
                const daysSinceEmptied = Math.max(0, Number(row.days_since_emptied));
                const emptiedIso =
                  row.bin_last_emptied_at instanceof Date
                    ? row.bin_last_emptied_at.toISOString()
                    : new Date(row.bin_last_emptied_at).toISOString();
                return {
                  binId: row.bin_id,
                  productId: row.product_id,
                  canonicalName: row.canonical_name,
                  qtyRemainingBase: Number(row.qty_remaining_base),
                  freshnessWindowDays,
                  daysSinceEmptied,
                  isStale: daysSinceEmptied > freshnessWindowDays,
                  binLastEmptiedAt: emptiedIso
                };
              }
            );

            // 3 & 4. Check 14-day sales history + per-product reorder & dead-stock metrics
            const historyRes = await tx.execute(sql`
              SELECT
                MIN(created_at) <= now() - interval '14 days' AS has_14d_history
              FROM stock_movements
              WHERE shop_id = ${shopId}::uuid
                AND movement_type = 'SALE_OUT'
            `);
            const has14dHistory = Boolean(
              (historyRes.rows[0] as { has_14d_history?: boolean | null } | undefined)
                ?.has_14d_history
            );

            const metricsRes = await tx.execute(sql`
              SELECT
                p.id AS product_id,
                p.canonical_name,
                p.sku_type,
                p.sell_unit_name AS unit_label,
                p.sell_unit_base_qty,
                p.conversion_factor_base,
                p.cost_price_paise,
                p.min_threshold_base,
                p.is_seasonal,
                to_char(p.seasonal_snoozed_until, 'YYYY-MM-DD') AS seasonal_snoozed_until,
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

            const lowStockReorder: InventoryOverviewResponse["lowStockReorder"] = [];
            const deadStock: InventoryOverviewResponse["deadStock"] = [];
            let totalDeadStockCapitalPaise = 0;

            for (const row of metricsRes.rows as unknown as RawProductInventoryMetricsRow[]) {
              const availableQtyBase = Number(row.available_qty_base);
              const sellUnitBaseQty = Math.max(1, Number(row.sell_unit_base_qty));
              const conversionFactorBase = Math.max(1, Number(row.conversion_factor_base));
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
                lowStockReorder.push({
                  productId: row.product_id,
                  canonicalName: row.canonical_name,
                  availableQtyBase,
                  thresholdBase,
                  suggestedOrderBase,
                  mode,
                  unitLabel: row.unit_label
                });
              }

              const snoozed =
                row.is_seasonal &&
                row.seasonal_snoozed_until !== null &&
                row.seasonal_snoozed_until >= businessDate;

              if (availableQtyBase > 0 && sale30d === 0 && row.has_aged_stock_30d) {
                const lockedCapitalPaise = Math.round(
                  (availableQtyBase * costPricePaise) / sellUnitBaseQty
                );
                if (!snoozed) {
                  totalDeadStockCapitalPaise += lockedCapitalPaise;
                }
                deadStock.push({
                  productId: row.product_id,
                  canonicalName: row.canonical_name,
                  availableQtyBase,
                  sellUnitBaseQty,
                  lockedCapitalPaise,
                  isSeasonal: row.is_seasonal,
                  seasonalSnoozedUntil: row.seasonal_snoozed_until ?? null
                });
              }
            }

            return InventoryOverviewResponseSchema.parse({
              expiryAtRisk,
              looseBins: looseBinsOverview,
              lowStockReorder,
              deadStock,
              totalDeadStockCapitalPaise
            });
          }
        );

        return reply.status(200).send(overview);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );

  app.post(
    "/api/v1/inventory/purchase",
    {
      schema: {
        tags: ["Inventory"],
        summary: "Record bulk bori/peti purchase intake into batches or loose bins with supplier ledger"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const headerIdemKey = request.headers["idempotency-key"];
      const rawBody =
        request.body && typeof request.body === "object" && !Array.isArray(request.body)
          ? {
              ...(request.body as Record<string, unknown>),
              ...(!("idempotencyKey" in (request.body as Record<string, unknown>)) &&
              typeof headerIdemKey === "string"
                ? { idempotencyKey: headerIdemKey }
                : {})
            }
          : request.body;

      const parsed = CreatePurchaseRequestSchema.safeParse(rawBody);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid purchase request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const requestHash = hashRequestPayload({
        supplierName: data.supplierName?.trim() ?? null,
        supplierInvoiceNo: data.supplierInvoiceNo?.trim() ?? null,
        purchaseDate: data.purchaseDate ?? null,
        cashPaidPaise: data.cashPaidPaise,
        upiPaidPaise: data.upiPaidPaise,
        creditPaise: data.creditPaise,
        source: data.source,
        items: data.items
      });

      const shopId = auth.shopId;

      try {
        const result = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const idem = await acquireIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            intent: "PURCHASE",
            requestHash
          });

          if (idem.kind === "CONFLICT_HASH_MISMATCH") {
            throw new ApiHttpError(
              422,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key already used with a different purchase payload"
            );
          }
          if (idem.kind === "IN_PROGRESS") {
            throw new ApiHttpError(
              409,
              "IDEMPOTENCY_IN_PROGRESS",
              "Purchase request with this idempotency key is already in progress"
            );
          }
          if (idem.kind === "REPLAY") {
            return {
              statusCode: 200,
              body: {
                ...idem.responseBody,
                idempotentReplay: true
              }
            };
          }

          const businessDate = await computeShopBusinessDate(tx, shopId);
          const purchaseDate = data.purchaseDate ?? businessDate;
          await getOrOpenDailyRegister(tx, shopId, purchaseDate);

          // Resolve all purchase line items
          const resolvedItems: Array<{
            product: ProductRow;
            qtyPurchaseUnits: number;
            qtyAddedBase: number;
            lineCostPaise: number;
            costPerUnitPaise: number;
            costPerSellUnitPaise: number;
            mrpPerSellUnitPaise: number;
            batchNo: string | null;
            expiryDate: string | null;
            resetLooseBin: boolean;
          }> = [];

          for (const item of data.items) {
            let matchedProduct: ProductRow | null = null;

            if (item.productId) {
              const [byId] = await tx
                .select()
                .from(products)
                .where(
                  and(
                    eq(products.shopId, shopId),
                    eq(products.id, item.productId),
                    eq(products.isActive, true)
                  )
                )
                .limit(1);
              matchedProduct = byId ?? null;
            } else if (item.skuCode?.trim()) {
              const [byCode] = await tx
                .select()
                .from(products)
                .where(
                  and(
                    eq(products.shopId, shopId),
                    eq(products.skuCode, item.skuCode.trim()),
                    eq(products.isActive, true)
                  )
                )
                .limit(1);
              matchedProduct = byCode ?? null;
            } else if (item.productName?.trim()) {
              const normName = transliterateIndicToLatin(item.productName);
              if (normName) {
                const [byCanon] = await tx
                  .select()
                  .from(products)
                  .where(
                    and(
                      eq(products.shopId, shopId),
                      eq(products.canonicalNameNormalized, normName),
                      eq(products.isActive, true)
                    )
                  )
                  .limit(1);
                if (byCanon) {
                  matchedProduct = byCanon;
                } else {
                  const [byAlias] = await tx
                    .select({ product: products })
                    .from(productAliases)
                    .innerJoin(
                      products,
                      and(
                        eq(products.shopId, productAliases.shopId),
                        eq(products.id, productAliases.productId)
                      )
                    )
                    .where(
                      and(
                        eq(productAliases.shopId, shopId),
                        eq(productAliases.aliasNormalized, normName),
                        eq(products.isActive, true)
                      )
                    )
                    .limit(1);
                  matchedProduct = byAlias?.product ?? null;
                }
              }
            }

            if (!matchedProduct) {
              throw new ApiHttpError(
                404,
                "PRODUCT_NOT_FOUND",
                `Could not resolve product in purchase item (${item.productId ?? item.skuCode ?? item.productName ?? "unknown"})`
              );
            }

            const convFactor = Math.max(1, Number(matchedProduct.conversionFactorBase));
            const qtyAddedBase = Math.round(item.qtyPurchaseUnits * convFactor);
            if (qtyAddedBase <= 0) {
              throw new ApiHttpError(
                400,
                "INVALID_PURCHASE_QTY",
                `Purchase quantity for ${matchedProduct.canonicalName} converts to 0 base units`
              );
            }

            const lineCostPaise = Math.round(item.qtyPurchaseUnits * item.costPerUnitPaise);
            const costPerSellUnitPaise = Math.round(
              (lineCostPaise * Number(matchedProduct.sellUnitBaseQty)) / qtyAddedBase
            );
            const mrpPerSellUnitPaise =
              item.mrpPerUnitPaise ?? Number(matchedProduct.sellPricePaise);

            resolvedItems.push({
              product: matchedProduct,
              qtyPurchaseUnits: item.qtyPurchaseUnits,
              qtyAddedBase,
              lineCostPaise,
              costPerUnitPaise: item.costPerUnitPaise,
              costPerSellUnitPaise,
              mrpPerSellUnitPaise,
              batchNo: item.batchNo?.trim() ?? null,
              expiryDate: item.expiryDate ?? null,
              resetLooseBin: item.resetLooseBin
            });
          }

          const totalPaise = resolvedItems.reduce((sum, item) => sum + item.lineCostPaise, 0);
          const cashPaidPaise = data.cashPaidPaise;
          const upiPaidPaise = data.upiPaidPaise;
          let creditPaise = data.creditPaise;

          if (cashPaidPaise === 0 && upiPaidPaise === 0 && creditPaise === 0 && totalPaise > 0) {
            creditPaise = totalPaise;
          } else if (cashPaidPaise + upiPaidPaise + creditPaise !== totalPaise) {
            throw new ApiHttpError(
              400,
              "PAYMENT_MISMATCH",
              `Purchase split (${cashPaidPaise + upiPaidPaise + creditPaise}) must equal total cost (${totalPaise})`
            );
          }

          // Resolve or create supplier
          let supplierId: string;
          if (data.supplierName?.trim()) {
            const supName = data.supplierName.trim();
            const supNorm = transliterateIndicToLatin(supName) || supName.toLowerCase();
            const [existingSup] = await tx
              .select({ id: suppliers.id })
              .from(suppliers)
              .where(and(eq(suppliers.shopId, shopId), eq(suppliers.nameNormalized, supNorm)))
              .limit(1);
            if (existingSup) {
              supplierId = existingSup.id;
            } else {
              const [createdSup] = await tx
                .insert(suppliers)
                .values({
                  shopId,
                  name: supName,
                  nameNormalized: supNorm,
                  leadTimeDays: 2,
                  isActive: true
                })
                .returning({ id: suppliers.id });
              if (!createdSup) {
                throw new Error("Failed to insert supplier");
              }
              supplierId = createdSup.id;
            }
          } else {
            const [firstSup] = await tx
              .select({ id: suppliers.id })
              .from(suppliers)
              .where(and(eq(suppliers.shopId, shopId), eq(suppliers.isActive, true)))
              .limit(1);
            if (firstSup) {
              supplierId = firstSup.id;
            } else {
              const [createdDefaultSup] = await tx
                .insert(suppliers)
                .values({
                  shopId,
                  name: "Local Wholesale Mandi",
                  nameNormalized: "local wholesale mandi",
                  leadTimeDays: 2,
                  isActive: true
                })
                .returning({ id: suppliers.id });
              if (!createdDefaultSup) {
                throw new Error("Failed to insert default supplier");
              }
              supplierId = createdDefaultSup.id;
            }
          }

          const [createdReceipt] = await tx
            .insert(purchaseReceipts)
            .values({
              shopId,
              supplierId,
              idempotencyKey: data.idempotencyKey,
              supplierInvoiceNo: data.supplierInvoiceNo?.trim() ?? null,
              status: "COMMITTED",
              totalPaise,
              cashPaidPaise,
              upiPaidPaise,
              creditPaise,
              rawTranscript: data.rawTranscript ?? null,
              source: data.source,
              purchaseDate
            })
            .returning({ id: purchaseReceipts.id });

          if (!createdReceipt) {
            throw new Error("Failed to insert purchase receipt");
          }

          // Lock loose bins in ascending productId order before updating
          const looseProductIds = Array.from(
            new Set(
              resolvedItems
                .filter((item) => item.product.skuType === "loose")
                .map((item) => item.product.id)
            )
          ).sort();

          const lockedBins = new Map<string, { id: string; qtyRemainingBase: number }>();
          for (const prodId of looseProductIds) {
            const binRes = await tx.execute(sql`
              SELECT id, qty_remaining_base
              FROM loose_bins
              WHERE shop_id = ${shopId}::uuid
                AND product_id = ${prodId}::uuid
              FOR UPDATE
            `);
            const existingBin = binRes.rows[0] as
              | { id: string; qty_remaining_base: number | string }
              | undefined;
            if (existingBin) {
              lockedBins.set(prodId, {
                id: existingBin.id,
                qtyRemainingBase: Number(existingBin.qty_remaining_base)
              });
            } else {
              const [createdBin] = await tx
                .insert(looseBins)
                .values({
                  shopId,
                  productId: prodId,
                  qtyRemainingBase: 0
                })
                .returning({ id: looseBins.id, qtyRemainingBase: looseBins.qtyRemainingBase });
              if (!createdBin) {
                throw new Error(`Failed to create loose bin for product ${prodId}`);
              }
              lockedBins.set(prodId, {
                id: createdBin.id,
                qtyRemainingBase: Number(createdBin.qtyRemainingBase)
              });
            }
          }

          const createdBatchIds: string[] = [];

          for (const item of resolvedItems) {
            await tx.insert(purchaseItems).values({
              shopId,
              purchaseReceiptId: createdReceipt.id,
              productId: item.product.id,
              productNameSnapshot: item.product.canonicalName,
              purchaseUnitName: item.product.purchaseUnitName || item.product.sellUnitName,
              qtyPurchaseUnits: item.qtyPurchaseUnits,
              qtyBaseAdded: item.qtyAddedBase,
              costPerUnitPaise: item.costPerSellUnitPaise,
              mrpPerUnitPaise: item.mrpPerSellUnitPaise,
              lineTotalPaise: item.lineCostPaise,
              batchNo: item.batchNo,
              expiryDate: item.expiryDate,
              isVoided: false
            });

            if (item.product.skuType === "packed") {
              const [createdBatch] = await tx
                .insert(inventoryBatches)
                .values({
                  shopId,
                  productId: item.product.id,
                  purchaseReceiptId: createdReceipt.id,
                  batchNo: item.batchNo,
                  qtyInitialBase: item.qtyAddedBase,
                  qtyRemainingBase: item.qtyAddedBase,
                  costPricePaise: item.costPerSellUnitPaise,
                  mrpPaise: item.mrpPerSellUnitPaise,
                  expiryDate: item.expiryDate,
                  status: "ACTIVE"
                })
                .returning({ id: inventoryBatches.id });

              if (!createdBatch) {
                throw new Error(`Failed to insert batch for ${item.product.canonicalName}`);
              }
              createdBatchIds.push(createdBatch.id);

              await tx.insert(stockMovements).values({
                shopId,
                productId: item.product.id,
                batchId: createdBatch.id,
                looseBinId: null,
                purchaseReceiptId: createdReceipt.id,
                movementType: "PURCHASE_IN",
                qtyDeltaBase: item.qtyAddedBase,
                unitCostPaiseSnapshot: item.costPerSellUnitPaise,
                note: `Purchase ${data.supplierInvoiceNo?.trim() ?? createdReceipt.id.slice(0, 8)}`
              });
            } else {
              const bin = lockedBins.get(item.product.id);
              if (!bin) {
                throw new Error(`Locked loose bin missing for ${item.product.id}`);
              }
              bin.qtyRemainingBase += item.qtyAddedBase;

              await tx
                .update(looseBins)
                .set({
                  qtyRemainingBase: bin.qtyRemainingBase,
                  lastRestockedAt: new Date(),
                  ...(item.resetLooseBin ? { binLastEmptiedAt: new Date() } : {})
                })
                .where(and(eq(looseBins.shopId, shopId), eq(looseBins.id, bin.id)));

              await tx.insert(stockMovements).values({
                shopId,
                productId: item.product.id,
                batchId: null,
                looseBinId: bin.id,
                purchaseReceiptId: createdReceipt.id,
                movementType: "PURCHASE_IN",
                qtyDeltaBase: item.qtyAddedBase,
                unitCostPaiseSnapshot: item.costPerSellUnitPaise,
                note: `Purchase ${data.supplierInvoiceNo?.trim() ?? createdReceipt.id.slice(0, 8)}`
              });
            }

            if (item.costPerSellUnitPaise > 0) {
              const oldCost = Number(item.product.costPricePaise);
              if (oldCost !== item.costPerSellUnitPaise) {
                await tx.insert(priceHistory).values({
                  shopId,
                  productId: item.product.id,
                  ...(auth.userId ? { changedByUserId: auth.userId } : {}),
                  priceType: "COST_PRICE",
                  oldPaise: oldCost,
                  newPaise: item.costPerSellUnitPaise,
                  source: "PURCHASE",
                  reason: `Purchase ${data.supplierInvoiceNo?.trim() ?? createdReceipt.id.slice(0, 8)}`
                });
              }
              await tx
                .update(products)
                .set({ costPricePaise: item.costPerSellUnitPaise, updatedAt: new Date() })
                .where(and(eq(products.shopId, shopId), eq(products.id, item.product.id)));
            }
          }

          let entrySeq = 1;
          if (totalPaise > 0) {
            await tx.insert(ledgerEntries).values({
              shopId,
              partyType: "SUPPLIER",
              supplierId,
              purchaseReceiptId: createdReceipt.id,
              txIdempotencyKey: data.idempotencyKey,
              entrySeq,
              entryType: "SUPPLIER_PURCHASE",
              direction: "CREDIT",
              paymentMode: "CREDIT",
              amountPaise: totalPaise,
              entryDate: purchaseDate,
              note: `Purchase receipt ${createdReceipt.id.slice(0, 8)}`,
              rawTranscript: data.rawTranscript ?? null
            });
            entrySeq += 1;
          }

          if (cashPaidPaise > 0) {
            await tx.insert(ledgerEntries).values({
              shopId,
              partyType: "SUPPLIER",
              supplierId,
              purchaseReceiptId: createdReceipt.id,
              txIdempotencyKey: data.idempotencyKey,
              entrySeq,
              entryType: "SUPPLIER_PAY",
              direction: "DEBIT",
              paymentMode: "CASH",
              amountPaise: cashPaidPaise,
              entryDate: purchaseDate,
              note: `Cash paid on purchase ${createdReceipt.id.slice(0, 8)}`,
              rawTranscript: data.rawTranscript ?? null
            });
            entrySeq += 1;
          }

          if (upiPaidPaise > 0) {
            await tx.insert(ledgerEntries).values({
              shopId,
              partyType: "SUPPLIER",
              supplierId,
              purchaseReceiptId: createdReceipt.id,
              txIdempotencyKey: data.idempotencyKey,
              entrySeq,
              entryType: "SUPPLIER_PAY",
              direction: "DEBIT",
              paymentMode: "UPI",
              amountPaise: upiPaidPaise,
              entryDate: purchaseDate,
              note: `UPI paid on purchase ${createdReceipt.id.slice(0, 8)}`,
              rawTranscript: data.rawTranscript ?? null
            });
          }

          const responseBody = {
            idempotentReplay: false,
            purchaseReceiptId: createdReceipt.id,
            supplierId,
            purchaseDate,
            totalPaise,
            cashPaidPaise,
            upiPaidPaise,
            creditPaise,
            itemsReceivedCount: resolvedItems.length,
            createdBatchIds
          };

          await completeIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            targetTable: "purchase_receipts",
            targetId: createdReceipt.id,
            responseStatus: 200,
            responseBody
          });

          return { statusCode: 201, body: responseBody };
        });

        return reply.status(result.statusCode).send(result.body);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );

  app.post(
    "/api/v1/inventory/loose-bins/:productId/empty",
    {
      schema: {
        tags: ["Inventory"],
        summary: "Mark a loose bin as emptied/rotated and append a BIN_ROTATION stock movement"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const params = request.params as { productId?: string };
      const productId = params.productId?.trim() ?? "";
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({
          error: "Invalid productId UUID",
          code: "INVALID_PRODUCT_ID"
        });
      }

      const shopId = auth.shopId;
      const headerIdemKey = request.headers["idempotency-key"];
      const idemKey =
        typeof headerIdemKey === "string" && headerIdemKey.trim().length > 0
          ? headerIdemKey.trim().slice(0, 128)
          : null;
      const idemNote = idemKey ? `Idempotency: ${idemKey}` : "Loose bin emptied and rotated";

      try {
        const result = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          if (idemKey) {
            const [priorRotation] = await tx
              .select({
                looseBinId: stockMovements.looseBinId,
                createdAt: stockMovements.createdAt
              })
              .from(stockMovements)
              .where(
                and(
                  eq(stockMovements.shopId, shopId),
                  eq(stockMovements.productId, productId),
                  eq(stockMovements.movementType, "BIN_ROTATION"),
                  eq(stockMovements.note, idemNote)
                )
              )
              .limit(1);

            if (priorRotation?.looseBinId) {
              return {
                ok: true,
                idempotentReplay: true,
                binId: priorRotation.looseBinId,
                productId,
                binLastEmptiedAt: priorRotation.createdAt.toISOString()
              };
            }
          }

          const [productRow] = await tx
            .select()
            .from(products)
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)))
            .limit(1);

          if (!productRow || productRow.skuType !== "loose") {
            throw new ApiHttpError(
              404,
              "LOOSE_PRODUCT_NOT_FOUND",
              `Loose product ${productId} not found in this shop`
            );
          }

          const binRes = await tx.execute(sql`
            SELECT id
            FROM loose_bins
            WHERE shop_id = ${shopId}::uuid
              AND product_id = ${productId}::uuid
            FOR UPDATE
          `);
          const binRow = binRes.rows[0] as { id: string } | undefined;
          if (!binRow) {
            throw new ApiHttpError(
              404,
              "LOOSE_BIN_NOT_FOUND",
              `Loose bin not found for product ${productId}`
            );
          }

          const now = new Date();
          await tx
            .update(looseBins)
            .set({ binLastEmptiedAt: now })
            .where(and(eq(looseBins.shopId, shopId), eq(looseBins.id, binRow.id)));

          await tx.insert(stockMovements).values({
            shopId,
            productId,
            batchId: null,
            looseBinId: binRow.id,
            movementType: "BIN_ROTATION",
            qtyDeltaBase: 0,
            unitCostPaiseSnapshot: Number(productRow.costPricePaise),
            note: idemNote
          });

          return {
            ok: true,
            binId: binRow.id,
            productId,
            binLastEmptiedAt: now.toISOString()
          };
        });

        return reply.status(200).send(result);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );

  app.patch(
    "/api/v1/inventory/products/:productId/seasonal",
    {
      schema: {
        tags: ["Inventory"],
        summary: "Toggle seasonal flag and optional snooze duration for dead-stock suppression"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const params = request.params as { productId?: string };
      const productId = params.productId?.trim() ?? "";
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({
          error: "Invalid productId UUID",
          code: "INVALID_PRODUCT_ID"
        });
      }

      const parsed = ToggleSeasonalRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid seasonal toggle request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const shopId = auth.shopId;

      try {
        const updated = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const [productRow] = await tx
            .select({ id: products.id })
            .from(products)
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)))
            .limit(1);

          if (!productRow) {
            throw new ApiHttpError(
              404,
              "PRODUCT_NOT_FOUND",
              `Product ${productId} not found in this shop`
            );
          }

          const businessDate = await computeShopBusinessDate(tx, shopId);
          const seasonalSnoozedUntil = data.isSeasonal
            ? addDaysIso(businessDate, data.snoozeDays ?? 90)
            : null;

          await tx
            .update(products)
            .set({
              isSeasonal: data.isSeasonal,
              seasonalSnoozedUntil
            })
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)));

          return {
            productId,
            isSeasonal: data.isSeasonal,
            seasonalSnoozedUntil
          };
        });

        return reply.status(200).send(updated);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );

  app.patch(
    "/api/v1/inventory/products/:productId/mrp",
    {
      schema: {
        tags: ["Inventory"],
        summary: "Update product MRP (sellPricePaise) for the authenticated shop"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const params = request.params as { productId?: string };
      const productId = params.productId?.trim() ?? "";
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({
          error: "Invalid productId UUID",
          code: "INVALID_PRODUCT_ID"
        });
      }

      const parsed = UpdateProductMrpRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid MRP update request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const { sellPricePaise } = parsed.data;
      const shopId = auth.shopId;

      try {
        const updated = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const [productRow] = await tx
            .select({
              id: products.id,
              canonicalName: products.canonicalName,
              sellPricePaise: products.sellPricePaise
            })
            .from(products)
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)))
            .limit(1);

          if (!productRow) {
            throw new ApiHttpError(
              404,
              "PRODUCT_NOT_FOUND",
              `Product ${productId} not found in this shop`
            );
          }

          const oldSell = Number(productRow.sellPricePaise);
          if (oldSell !== sellPricePaise) {
            await tx.insert(priceHistory).values({
              shopId,
              productId,
              ...(auth.userId ? { changedByUserId: auth.userId } : {}),
              priceType: "SELL_MRP",
              oldPaise: oldSell,
              newPaise: sellPricePaise,
              source: "MRP_QUICK_EDIT",
              reason: "Manual MRP update"
            });
          }

          await tx
            .update(products)
            .set({ sellPricePaise, updatedAt: new Date() })
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)));

          return {
            productId,
            canonicalName: productRow.canonicalName,
            sellPricePaise
          };
        });

        return reply.status(200).send(updated);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );

  // Categories CRUD
  app.get(
    "/api/v1/categories",
    { schema: { tags: ["Inventory"], summary: "List shop product categories" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const rows = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        return tx
          .select({ id: categories.id, name: categories.name })
          .from(categories)
          .where(eq(categories.shopId, auth.shopId))
          .orderBy(asc(categories.name));
      });
      return reply.status(200).send({ categories: rows });
    }
  );

  app.post(
    "/api/v1/categories",
    { schema: { tags: ["Inventory"], summary: "Create a product category" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const parsed = CreateCategoryRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid category payload", code: "VALIDATION_ERROR", issues: parsed.error.issues });
      }
      const nameTrimmed = parsed.data.name.trim();
      const [created] = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        return tx
          .insert(categories)
          .values({
            shopId: auth.shopId,
            name: nameTrimmed,
            nameNormalized: transliterateIndicToLatin(nameTrimmed) || nameTrimmed.toLowerCase()
          })
          .onConflictDoNothing({ target: [categories.shopId, categories.nameNormalized] })
          .returning({ id: categories.id, name: categories.name });
      });
      if (!created) {
        return reply.status(409).send({ error: "Category already exists", code: "CATEGORY_EXISTS" });
      }
      return reply.status(201).send({ category: created });
    }
  );

  // Full Product CRUD
  app.get(
    "/api/v1/products",
    { schema: { tags: ["Inventory"], summary: "List products with optional search, category, and active filters" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const q = request.query as { search?: string; categoryId?: string; includeInactive?: string };
      const includeInactive = q.includeInactive === "true";

      const list = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const res = await tx.execute(sql`
          SELECT
            p.id, p.sku_code, p.canonical_name, p.sku_type, p.base_unit,
            p.sell_unit_name, p.sell_unit_base_qty, p.purchase_unit_name,
            p.conversion_factor_base, p.sell_price_paise, p.cost_price_paise,
            p.gst_rate_bps, p.is_mrp_inclusive, p.is_frequent, p.is_seasonal,
            to_char(p.seasonal_snoozed_until, 'YYYY-MM-DD') AS seasonal_snoozed_until,
            p.freshness_window_days, p.min_threshold_base, p.category_id,
            c.name AS category_name, p.is_active,
            COALESCE(array_agg(DISTINCT pa.alias_normalized) FILTER (WHERE pa.alias_normalized IS NOT NULL), '{}') AS aliases,
            CASE WHEN p.sku_type = 'packed' THEN COALESCE(b.batch_qty, 0) ELSE COALESCE(lb.qty_remaining_base, 0) END::bigint AS available_qty_base
          FROM products p
          LEFT JOIN categories c ON c.shop_id = p.shop_id AND c.id = p.category_id
          LEFT JOIN product_aliases pa ON pa.shop_id = p.shop_id AND pa.product_id = p.id
          LEFT JOIN (
            SELECT shop_id, product_id, SUM(qty_remaining_base)::bigint AS batch_qty
            FROM inventory_batches
            WHERE shop_id = ${auth.shopId}::uuid AND status = 'ACTIVE' AND qty_remaining_base > 0
            GROUP BY shop_id, product_id
          ) b ON b.shop_id = p.shop_id AND b.product_id = p.id
          LEFT JOIN loose_bins lb ON lb.shop_id = p.shop_id AND lb.product_id = p.id
          WHERE p.shop_id = ${auth.shopId}::uuid
            ${includeInactive ? sql`` : sql`AND p.is_active = true`}
            ${q.categoryId && UUID_REGEX.test(q.categoryId) ? sql`AND p.category_id = ${q.categoryId}::uuid` : sql``}
          GROUP BY p.id, c.name, b.batch_qty, lb.qty_remaining_base
          ORDER BY p.is_active DESC, p.canonical_name ASC
        `);

        const presetRows = await tx
          .select()
          .from(productUnitPresets)
          .where(eq(productUnitPresets.shopId, auth.shopId))
          .orderBy(asc(productUnitPresets.sortOrder));
        const presetsByProd = new Map<string, Array<{ id: string; label: string; qtyBase: number; unitName: string; sortOrder: number }>>();
        for (const pr of presetRows) {
          const arr = presetsByProd.get(pr.productId) ?? [];
          arr.push({ id: pr.id, label: pr.label, qtyBase: Number(pr.qtyBase), unitName: pr.unitName, sortOrder: pr.sortOrder });
          presetsByProd.set(pr.productId, arr);
        }

        const searchLower = q.search?.trim().toLowerCase() ?? "";
        const rows = res.rows as Array<Record<string, unknown>>;
        return rows
          .map((row): BootstrapProduct => ({
            id: String(row["id"]),
            skuCode: row["sku_code"] ? String(row["sku_code"]) : null,
            canonicalName: String(row["canonical_name"]),
            aliases: Array.isArray(row["aliases"]) ? (row["aliases"] as string[]) : [],
            skuType: row["sku_type"] === "loose" ? "loose" : "packed",
            baseUnit: row["base_unit"] === "g" || row["base_unit"] === "ml" ? row["base_unit"] : "pcs",
            sellUnitName: String(row["sell_unit_name"]),
            sellUnitBaseQty: Number(row["sell_unit_base_qty"]),
            purchaseUnitName: row["purchase_unit_name"] ? String(row["purchase_unit_name"]) : null,
            conversionFactorBase: Number(row["conversion_factor_base"]),
            sellPricePaise: Number(row["sell_price_paise"]),
            costPricePaise: Number(row["cost_price_paise"]),
            gstRateBps: Number(row["gst_rate_bps"]),
            isMrpInclusive: Boolean(row["is_mrp_inclusive"]),
            isFrequent: Boolean(row["is_frequent"]),
            isSeasonal: Boolean(row["is_seasonal"]),
            seasonalSnoozedUntil: row["seasonal_snoozed_until"] ? String(row["seasonal_snoozed_until"]) : null,
            freshnessWindowDays: row["freshness_window_days"] !== null ? Number(row["freshness_window_days"]) : null,
            minThresholdBase: Number(row["min_threshold_base"]),
            availableQtyBase: Number(row["available_qty_base"]),
            categoryId: row["category_id"] ? String(row["category_id"]) : null,
            categoryName: row["category_name"] ? String(row["category_name"]) : null,
            unitCategory: inferUnitCategory(
              row["base_unit"] === "g" || row["base_unit"] === "ml" ? row["base_unit"] : "pcs"
            ),
            isActive: Boolean(row["is_active"]),
            unitPresets: presetsByProd.get(String(row["id"])) ?? []
          }))
          .filter((item) => {
            if (!searchLower) return true;
            return (
              item.canonicalName.toLowerCase().includes(searchLower) ||
              (item.skuCode?.toLowerCase().includes(searchLower) ?? false) ||
              item.aliases.some((a) => a.toLowerCase().includes(searchLower))
            );
          });
      });

      return reply.status(200).send({ products: list });
    }
  );

  app.post(
    "/api/v1/products",
    { schema: { tags: ["Inventory"], summary: "Create a new product with unit presets and optional opening stock" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const parsed = CreateProductRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid product payload", code: "VALIDATION_ERROR", issues: parsed.error.issues });
      }
      const d = parsed.data;
      const shopId = auth.shopId;

      try {
        const created = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
        const nameNorm = transliterateIndicToLatin(d.canonicalName) || d.canonicalName.trim().toLowerCase();
        const [prod] = await tx
          .insert(products)
          .values({
            shopId,
            skuCode: d.skuCode?.trim() || null,
            canonicalName: d.canonicalName.trim(),
            canonicalNameNormalized: nameNorm,
            categoryId: d.categoryId ?? null,
            skuType: d.skuType,
            baseUnit: d.baseUnit,
            sellUnitName: d.sellUnitName.trim(),
            sellUnitBaseQty: d.sellUnitBaseQty,
            purchaseUnitName: d.purchaseUnitName?.trim() || d.sellUnitName.trim(),
            conversionFactorBase: d.conversionFactorBase,
            sellPricePaise: d.sellPricePaise,
            costPricePaise: d.costPricePaise,
            gstRateBps: d.gstRateBps,
            isMrpInclusive: d.isMrpInclusive,
            isFrequent: d.isFrequent,
            isSeasonal: d.isSeasonal,
            freshnessWindowDays: d.freshnessWindowDays ?? (d.skuType === "loose" ? 60 : null),
            minThresholdBase: d.minThresholdBase,
            isActive: true
          })
          .returning();

        if (!prod) throw new Error("Failed to insert product");

        const rawAliases = [d.canonicalName, ...d.aliases];
        const seenAliases = new Set<string>();
        const aliasRows: Array<{
          shopId: string;
          productId: string;
          aliasText: string;
          aliasNormalized: string;
          languageCode: string;
        }> = [];
        for (const a of rawAliases) {
          const trimmed = a.trim();
          const norm = transliterateIndicToLatin(trimmed);
          if (!trimmed || !norm || seenAliases.has(norm)) continue;
          seenAliases.add(norm);
          aliasRows.push({ shopId, productId: prod.id, aliasText: trimmed, aliasNormalized: norm, languageCode: "en" });
        }
        if (aliasRows.length > 0) {
          await tx.insert(productAliases).values(aliasRows);
        }

        if (d.unitPresets && d.unitPresets.length > 0) {
          await tx.insert(productUnitPresets).values(
            d.unitPresets.map((up, idx) => ({
              shopId,
              productId: prod.id,
              label: up.label.trim(),
              qtyBase: up.qtyBase,
              unitName: up.unitName.trim(),
              sortOrder: up.sortOrder ?? idx
            }))
          );
        }

        if (d.openingQtyBase > 0) {
          if (d.skuType === "packed") {
            const [batch] = await tx
              .insert(inventoryBatches)
              .values({
                shopId,
                productId: prod.id,
                batchNo: "OPENING",
                qtyInitialBase: d.openingQtyBase,
                qtyRemainingBase: d.openingQtyBase,
                costPricePaise: d.costPricePaise,
                mrpPaise: d.sellPricePaise,
                status: "ACTIVE"
              })
              .returning({ id: inventoryBatches.id });
            if (batch) {
              await tx.insert(stockMovements).values({
                shopId,
                productId: prod.id,
                batchId: batch.id,
                movementType: "OPENING_STOCK",
                qtyDeltaBase: d.openingQtyBase,
                unitCostPaiseSnapshot: d.costPricePaise,
                note: "Initial product opening stock"
              });
            }
          } else {
            const [bin] = await tx
              .insert(looseBins)
              .values({ shopId, productId: prod.id, qtyRemainingBase: d.openingQtyBase })
              .returning({ id: looseBins.id });
            if (bin) {
              await tx.insert(stockMovements).values({
                shopId,
                productId: prod.id,
                looseBinId: bin.id,
                movementType: "OPENING_STOCK",
                qtyDeltaBase: d.openingQtyBase,
                unitCostPaiseSnapshot: d.costPricePaise,
                note: "Initial loose bin opening stock"
              });
            }
          }
        } else if (d.skuType === "loose") {
          await tx.insert(looseBins).values({ shopId, productId: prod.id, qtyRemainingBase: 0 });
        }

        return prod;
        });

        return reply.status(201).send({ product: created });
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        const pgCode = extractPgErrorCode(err);
        if (pgCode === "23505") {
          return reply.status(409).send({
            error: "A product with this name or SKU code already exists",
            code: "PRODUCT_EXISTS"
          });
        }
        if (pgCode === "23503") {
          return reply.status(400).send({
            error: "Selected category does not exist in this shop",
            code: "INVALID_CATEGORY"
          });
        }
        if (pgCode === "23514") {
          return reply.status(400).send({
            error: "Product constraint check failed",
            code: "VALIDATION_ERROR"
          });
        }
        throw err;
      }
    }
  );

  app.patch(
    "/api/v1/products/:productId",
    { schema: { tags: ["Inventory"], summary: "Edit product metadata, unit presets, cost/MRP with price history" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const productId = ((request.params as { productId?: string }).productId ?? "").trim();
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({ error: "Invalid productId UUID", code: "INVALID_PRODUCT_ID" });
      }
      const parsed = UpdateProductRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid product update", code: "VALIDATION_ERROR", issues: parsed.error.issues });
      }
      const d = parsed.data;
      const shopId = auth.shopId;

      try {
        const updated = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const [existing] = await tx
            .select()
            .from(products)
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)))
            .limit(1);
          if (!existing) {
            throw new ApiHttpError(404, "PRODUCT_NOT_FOUND", `Product ${productId} not found`);
          }

          if (d.sellPricePaise !== undefined && d.sellPricePaise !== Number(existing.sellPricePaise)) {
            await tx.insert(priceHistory).values({
              shopId,
              productId,
              ...(auth.userId ? { changedByUserId: auth.userId } : {}),
              priceType: "SELL_MRP",
              oldPaise: Number(existing.sellPricePaise),
              newPaise: d.sellPricePaise,
              source: "MANUAL",
              reason: d.priceChangeReason?.trim() ?? "Product MRP updated"
            });
          }

          if (d.costPricePaise !== undefined && d.costPricePaise !== Number(existing.costPricePaise)) {
            await tx.insert(priceHistory).values({
              shopId,
              productId,
              ...(auth.userId ? { changedByUserId: auth.userId } : {}),
              priceType: "COST_PRICE",
              oldPaise: Number(existing.costPricePaise),
              newPaise: d.costPricePaise,
              source: "MANUAL",
              reason: d.priceChangeReason?.trim() ?? "Product cost updated"
            });
          }

          const patch: Record<string, unknown> = { updatedAt: new Date() };
          if (d.canonicalName !== undefined) {
            patch["canonicalName"] = d.canonicalName.trim();
            patch["canonicalNameNormalized"] =
              transliterateIndicToLatin(d.canonicalName) || d.canonicalName.trim().toLowerCase();
          }
          if (d.skuCode !== undefined) patch["skuCode"] = d.skuCode?.trim() || null;
          if (d.categoryId !== undefined) patch["categoryId"] = d.categoryId;
          if (d.skuType !== undefined) patch["skuType"] = d.skuType;
          if (d.baseUnit !== undefined) patch["baseUnit"] = d.baseUnit;
          if (d.sellUnitName !== undefined) patch["sellUnitName"] = d.sellUnitName.trim();
          if (d.sellUnitBaseQty !== undefined) patch["sellUnitBaseQty"] = d.sellUnitBaseQty;
          if (d.purchaseUnitName !== undefined) patch["purchaseUnitName"] = d.purchaseUnitName?.trim() || null;
          if (d.conversionFactorBase !== undefined) patch["conversionFactorBase"] = d.conversionFactorBase;
          if (d.sellPricePaise !== undefined) patch["sellPricePaise"] = d.sellPricePaise;
          if (d.costPricePaise !== undefined) patch["costPricePaise"] = d.costPricePaise;
          if (d.gstRateBps !== undefined) patch["gstRateBps"] = d.gstRateBps;
          if (d.isMrpInclusive !== undefined) patch["isMrpInclusive"] = d.isMrpInclusive;
          if (d.isFrequent !== undefined) patch["isFrequent"] = d.isFrequent;
          if (d.isSeasonal !== undefined) patch["isSeasonal"] = d.isSeasonal;
          if (d.freshnessWindowDays !== undefined) patch["freshnessWindowDays"] = d.freshnessWindowDays;
          if (d.minThresholdBase !== undefined) patch["minThresholdBase"] = d.minThresholdBase;
          if (d.isActive !== undefined) patch["isActive"] = d.isActive;

          const [saved] = await tx
            .update(products)
            .set(patch)
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)))
            .returning();

          if (d.aliases) {
            await tx
              .delete(productAliases)
              .where(and(eq(productAliases.shopId, shopId), eq(productAliases.productId, productId)));
            const seenAliases = new Set<string>();
            const effectiveName = d.canonicalName?.trim() || existing.canonicalName;
            const aliasRows: Array<{
              shopId: string;
              productId: string;
              aliasText: string;
              aliasNormalized: string;
              languageCode: string;
            }> = [];
            for (const rawAlias of [effectiveName, ...d.aliases]) {
              const trimmed = rawAlias.trim();
              const norm = transliterateIndicToLatin(trimmed) || trimmed.toLowerCase();
              if (!trimmed || !norm || seenAliases.has(norm)) continue;
              seenAliases.add(norm);
              aliasRows.push({
                shopId,
                productId,
                aliasText: trimmed,
                aliasNormalized: norm,
                languageCode: "en"
              });
            }
            if (aliasRows.length > 0) {
              await tx.insert(productAliases).values(aliasRows);
            }
          }

          if (d.unitPresets) {
            await tx
              .delete(productUnitPresets)
              .where(and(eq(productUnitPresets.shopId, shopId), eq(productUnitPresets.productId, productId)));
            if (d.unitPresets.length > 0) {
              await tx.insert(productUnitPresets).values(
                d.unitPresets.map((up, idx) => ({
                  shopId,
                  productId,
                  label: up.label.trim(),
                  qtyBase: up.qtyBase,
                  unitName: up.unitName.trim(),
                  sortOrder: up.sortOrder ?? idx
                }))
              );
            }
          }

          return saved;
        });

        return reply.status(200).send({ product: updated });
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        const pgCode = extractPgErrorCode(err);
        if (pgCode === "23505") {
          return reply.status(409).send({
            error: "A product with this name or SKU code already exists",
            code: "PRODUCT_EXISTS"
          });
        }
        if (pgCode === "23503") {
          return reply.status(400).send({
            error: "Selected category does not exist in this shop",
            code: "INVALID_CATEGORY"
          });
        }
        if (pgCode === "23514") {
          return reply.status(400).send({
            error: "Product constraint check failed",
            code: "VALIDATION_ERROR"
          });
        }
        throw err;
      }
    }
  );

  app.delete(
    "/api/v1/products/:productId",
    { schema: { tags: ["Inventory"], summary: "Safely deactivate a product without deleting historical records" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const productId = ((request.params as { productId?: string }).productId ?? "").trim();
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({ error: "Invalid productId UUID", code: "INVALID_PRODUCT_ID" });
      }

      const [updated] = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        return tx
          .update(products)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(products.shopId, auth.shopId), eq(products.id, productId)))
          .returning({ id: products.id, canonicalName: products.canonicalName });
      });
      if (!updated) {
        return reply.status(404).send({ error: "Product not found", code: "PRODUCT_NOT_FOUND" });
      }
      return reply.status(200).send({ ok: true, productId: updated.id, isActive: false });
    }
  );

  app.post(
    "/api/v1/products/:productId/adjust",
    { schema: { tags: ["Inventory"], summary: "Record manual stock adjustment with movement audit" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const productId = ((request.params as { productId?: string }).productId ?? "").trim();
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({ error: "Invalid productId UUID", code: "INVALID_PRODUCT_ID" });
      }
      const parsed = StockAdjustRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid adjustment", code: "VALIDATION_ERROR", issues: parsed.error.issues });
      }
      const { qtyDeltaBase, reason } = parsed.data;
      const shopId = auth.shopId;

      try {
        const result = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const [prod] = await tx
            .select()
            .from(products)
            .where(and(eq(products.shopId, shopId), eq(products.id, productId)))
            .limit(1);
          if (!prod) throw new ApiHttpError(404, "PRODUCT_NOT_FOUND", "Product not found");

          if (prod.skuType === "loose") {
            await tx.execute(sql`
              SELECT id
              FROM loose_bins
              WHERE shop_id = ${shopId}::uuid AND product_id = ${productId}::uuid
              FOR UPDATE
            `);
            const [bin] = await tx
              .select()
              .from(looseBins)
              .where(and(eq(looseBins.shopId, shopId), eq(looseBins.productId, productId)))
              .limit(1);
            const currentQty = bin ? Number(bin.qtyRemainingBase) : 0;
            const nextQty = currentQty + qtyDeltaBase;
            if (nextQty < 0) {
              throw new ApiHttpError(409, "INSUFFICIENT_STOCK", `Cannot reduce loose bin below 0 (available ${currentQty})`);
            }
            let targetBinId = bin?.id;
            if (bin) {
              await tx
                .update(looseBins)
                .set({ qtyRemainingBase: nextQty, updatedAt: new Date() })
                .where(and(eq(looseBins.shopId, shopId), eq(looseBins.id, bin.id)));
            } else {
              const [newBin] = await tx
                .insert(looseBins)
                .values({ shopId, productId, qtyRemainingBase: nextQty })
                .returning({ id: looseBins.id });
              targetBinId = newBin?.id;
            }
            await tx.insert(stockMovements).values({
              shopId,
              productId,
              looseBinId: targetBinId!,
              movementType: "ADJUSTMENT",
              qtyDeltaBase,
              unitCostPaiseSnapshot: Number(prod.costPricePaise),
              note: reason.trim()
            });
            return { availableQtyBase: nextQty };
          }

          if (qtyDeltaBase > 0) {
            const [newBatch] = await tx
              .insert(inventoryBatches)
              .values({
                shopId,
                productId,
                batchNo: `ADJ-${new Date().toISOString().slice(0, 10)}`,
                qtyInitialBase: qtyDeltaBase,
                qtyRemainingBase: qtyDeltaBase,
                costPricePaise: Number(prod.costPricePaise),
                mrpPaise: Number(prod.sellPricePaise),
                status: "ACTIVE"
              })
              .returning({ id: inventoryBatches.id });
            if (newBatch) {
              await tx.insert(stockMovements).values({
                shopId,
                productId,
                batchId: newBatch.id,
                movementType: "ADJUSTMENT",
                qtyDeltaBase,
                unitCostPaiseSnapshot: Number(prod.costPricePaise),
                note: reason.trim()
              });
            }
          } else {
            let remainingToDeduct = Math.abs(qtyDeltaBase);
            const lockedBatchesRes = await tx.execute(sql`
              SELECT id, qty_remaining_base, cost_price_paise
              FROM inventory_batches
              WHERE shop_id = ${shopId}::uuid
                AND product_id = ${productId}::uuid
                AND status = 'ACTIVE'
              ORDER BY received_at ASC
              FOR UPDATE
            `);
            const activeBatches = lockedBatchesRes.rows.map((r) => ({
              id: String(r["id"]),
              qtyRemainingBase: Number(r["qty_remaining_base"] ?? 0),
              costPricePaise: Number(r["cost_price_paise"] ?? 0)
            }));
            const totalAvail = activeBatches.reduce((sum, b) => sum + Number(b.qtyRemainingBase), 0);
            if (totalAvail < remainingToDeduct) {
              throw new ApiHttpError(409, "INSUFFICIENT_STOCK", `Cannot reduce stock below 0 (available ${totalAvail})`);
            }
            for (const b of activeBatches) {
              if (remainingToDeduct <= 0) break;
              const avail = Number(b.qtyRemainingBase);
              if (avail <= 0) continue;
              const take = Math.min(avail, remainingToDeduct);
              remainingToDeduct -= take;
              const nextRem = avail - take;
              await tx
                .update(inventoryBatches)
                .set({ qtyRemainingBase: nextRem, status: nextRem === 0 ? "DEPLETED" : "ACTIVE", updatedAt: new Date() })
                .where(and(eq(inventoryBatches.shopId, shopId), eq(inventoryBatches.id, b.id)));
              await tx.insert(stockMovements).values({
                shopId,
                productId,
                batchId: b.id,
                movementType: "ADJUSTMENT",
                qtyDeltaBase: -take,
                unitCostPaiseSnapshot: Number(b.costPricePaise),
                note: reason.trim()
              });
            }
          }

          const availRes = await tx.execute(sql`
            SELECT COALESCE(SUM(qty_remaining_base), 0)::bigint AS total
            FROM inventory_batches
            WHERE shop_id = ${shopId}::uuid AND product_id = ${productId}::uuid AND status = 'ACTIVE'
          `);
          return { availableQtyBase: Number((availRes.rows[0] as { total?: number | string } | undefined)?.total ?? 0) };
        });

        return reply.status(200).send(result);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );

  app.get(
    "/api/v1/products/:productId/history",
    { schema: { tags: ["Inventory"], summary: "Retrieve stock movements and price change history for a product" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const productId = ((request.params as { productId?: string }).productId ?? "").trim();
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({ error: "Invalid productId UUID", code: "INVALID_PRODUCT_ID" });
      }

      const payload = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const [prod] = await tx
          .select()
          .from(products)
          .where(and(eq(products.shopId, auth.shopId), eq(products.id, productId)))
          .limit(1);
        if (!prod) return null;

        const availRes = await tx.execute(sql`
          SELECT CASE WHEN ${prod.skuType} = 'packed' THEN (
            SELECT COALESCE(SUM(qty_remaining_base), 0) FROM inventory_batches
            WHERE shop_id = ${auth.shopId}::uuid AND product_id = ${productId}::uuid AND status = 'ACTIVE'
          ) ELSE (
            SELECT COALESCE(SUM(qty_remaining_base), 0) FROM loose_bins
            WHERE shop_id = ${auth.shopId}::uuid AND product_id = ${productId}::uuid
          ) END::bigint AS avail
        `);
        const availableQtyBase = Number((availRes.rows[0] as { avail?: number | string } | undefined)?.avail ?? 0);

        const moves = await tx
          .select()
          .from(stockMovements)
          .where(and(eq(stockMovements.shopId, auth.shopId), eq(stockMovements.productId, productId)))
          .orderBy(desc(stockMovements.createdAt))
          .limit(60);

        const prices = await tx
          .select()
          .from(priceHistory)
          .where(and(eq(priceHistory.shopId, auth.shopId), eq(priceHistory.productId, productId)))
          .orderBy(desc(priceHistory.createdAt))
          .limit(50);

        return ProductHistoryResponseSchema.parse({
          product: {
            id: prod.id,
            skuCode: prod.skuCode,
            canonicalName: prod.canonicalName,
            aliases: [],
            skuType: prod.skuType as "packed" | "loose",
            baseUnit: prod.baseUnit as "g" | "ml" | "pcs",
            sellUnitName: prod.sellUnitName,
            sellUnitBaseQty: Number(prod.sellUnitBaseQty),
            purchaseUnitName: prod.purchaseUnitName,
            conversionFactorBase: Number(prod.conversionFactorBase),
            sellPricePaise: Number(prod.sellPricePaise),
            costPricePaise: Number(prod.costPricePaise),
            gstRateBps: Number(prod.gstRateBps),
            isMrpInclusive: prod.isMrpInclusive,
            isFrequent: prod.isFrequent,
            isSeasonal: prod.isSeasonal,
            seasonalSnoozedUntil: prod.seasonalSnoozedUntil,
            freshnessWindowDays: prod.freshnessWindowDays,
            minThresholdBase: Number(prod.minThresholdBase),
            availableQtyBase,
            isActive: prod.isActive
          },
          movements: moves.map((m) => ({
            id: m.id,
            movementType: m.movementType,
            qtyDeltaBase: Number(m.qtyDeltaBase),
            unitCostPaise: Number(m.unitCostPaiseSnapshot),
            note: m.note,
            createdAt: m.createdAt.toISOString()
          })),
          priceHistory: prices.map((ph) => ({
            id: ph.id,
            ...(ph.priceType === "SELL_MRP"
              ? { oldSellPricePaise: Number(ph.oldPaise), newSellPricePaise: Number(ph.newPaise) }
              : { oldCostPricePaise: Number(ph.oldPaise), newCostPricePaise: Number(ph.newPaise) }),
            reason: ph.reason,
            source: ph.source,
            changedAt: ph.createdAt.toISOString()
          }))
        });
      });

      if (!payload) {
        return reply.status(404).send({ error: "Product not found", code: "PRODUCT_NOT_FOUND" });
      }
      return reply.status(200).send(payload);
    }
  );

  // Purchase CRUD
  app.get(
    "/api/v1/purchases",
    { schema: { tags: ["Inventory"], summary: "List recorded purchase receipts and line items" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;

      const payload = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const receipts = await tx
          .select({
            id: purchaseReceipts.id,
            supplierName: suppliers.name,
            supplierInvoiceNo: purchaseReceipts.supplierInvoiceNo,
            purchaseDate: purchaseReceipts.purchaseDate,
            totalPaise: purchaseReceipts.totalPaise,
            cashPaidPaise: purchaseReceipts.cashPaidPaise,
            upiPaidPaise: purchaseReceipts.upiPaidPaise,
            creditPaise: purchaseReceipts.creditPaise,
            status: purchaseReceipts.status,
            source: purchaseReceipts.source,
            voidReason: purchaseReceipts.voidReason,
            createdAt: purchaseReceipts.createdAt
          })
          .from(purchaseReceipts)
          .leftJoin(suppliers, and(eq(suppliers.shopId, purchaseReceipts.shopId), eq(suppliers.id, purchaseReceipts.supplierId)))
          .where(eq(purchaseReceipts.shopId, auth.shopId))
          .orderBy(desc(purchaseReceipts.purchaseDate), desc(purchaseReceipts.createdAt))
          .limit(60);

        const receiptIds = receipts.map((r) => r.id);
        const itemRows = receiptIds.length
          ? await tx
              .select()
              .from(purchaseItems)
              .where(and(eq(purchaseItems.shopId, auth.shopId), inArray(purchaseItems.purchaseReceiptId, receiptIds)))
          : [];

        const itemsByReceipt = new Map<string, typeof itemRows>();
        for (const it of itemRows) {
          const arr = itemsByReceipt.get(it.purchaseReceiptId) ?? [];
          arr.push(it);
          itemsByReceipt.set(it.purchaseReceiptId, arr);
        }

        return PurchaseListResponseSchema.parse({
          purchases: receipts.map((r) => ({
            id: r.id,
            supplierName: r.supplierName ?? "Supplier",
            supplierInvoiceNo: r.supplierInvoiceNo,
            purchaseDate: r.purchaseDate,
            totalAmountPaise: Number(r.totalPaise),
            cashPaidPaise: Number(r.cashPaidPaise),
            upiPaidPaise: Number(r.upiPaidPaise),
            creditPaise: Number(r.creditPaise),
            status: r.status,
            source: r.source,
            notes: r.voidReason,
            createdAt: r.createdAt.toISOString(),
            items: (itemsByReceipt.get(r.id) ?? []).map((it) => ({
              id: it.id,
              productId: it.productId,
              productNameSnapshot: it.productNameSnapshot,
              purchaseUnitName: it.purchaseUnitName,
              qtyPurchaseUnits: Number(it.qtyPurchaseUnits),
              qtyBaseAdded: Number(it.qtyBaseAdded),
              costPerUnitPaise: Number(it.costPerUnitPaise),
              mrpPerUnitPaise: Number(it.mrpPerUnitPaise),
              lineTotalPaise: Number(it.lineTotalPaise),
              batchNo: it.batchNo,
              expiryDate: it.expiryDate,
              isVoided: it.isVoided
            }))
          }))
        });
      });

      return reply.status(200).send(payload);
    }
  );

  app.patch(
    "/api/v1/purchases/:purchaseId",
    { schema: { tags: ["Inventory"], summary: "Edit purchase metadata (supplier, invoice no, date)" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const purchaseId = ((request.params as { purchaseId?: string }).purchaseId ?? "").trim();
      if (!UUID_REGEX.test(purchaseId)) {
        return reply.status(400).send({ error: "Invalid purchaseId UUID", code: "INVALID_PURCHASE_ID" });
      }
      const parsed = UpdatePurchaseRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid purchase update", code: "VALIDATION_ERROR", issues: parsed.error.issues });
      }
      const d = parsed.data;
      const shopId = auth.shopId;

      try {
        const updated = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const [existing] = await tx
            .select()
            .from(purchaseReceipts)
            .where(and(eq(purchaseReceipts.shopId, shopId), eq(purchaseReceipts.id, purchaseId)))
            .limit(1);
          if (!existing) throw new ApiHttpError(404, "PURCHASE_NOT_FOUND", "Purchase not found");
          if (existing.status === "VOIDED") {
            throw new ApiHttpError(409, "PURCHASE_VOIDED", "Cannot edit a voided purchase");
          }

          let supplierId = existing.supplierId;
          if (d.supplierName?.trim()) {
            const supName = d.supplierName.trim();
            const supNorm = transliterateIndicToLatin(supName) || supName.toLowerCase();
            const [foundSup] = await tx
              .select({ id: suppliers.id })
              .from(suppliers)
              .where(and(eq(suppliers.shopId, shopId), eq(suppliers.nameNormalized, supNorm)))
              .limit(1);
            if (foundSup) {
              supplierId = foundSup.id;
            } else {
              const [createdSup] = await tx
                .insert(suppliers)
                .values({ shopId, name: supName, nameNormalized: supNorm, leadTimeDays: 2, isActive: true })
                .returning({ id: suppliers.id });
              supplierId = createdSup?.id ?? supplierId;
            }
          }

          const patch: Record<string, unknown> = { updatedAt: new Date() };
          if (supplierId !== existing.supplierId) patch["supplierId"] = supplierId;
          if (d.supplierInvoiceNo !== undefined) patch["supplierInvoiceNo"] = d.supplierInvoiceNo?.trim() || null;
          if (d.purchaseDate !== undefined) patch["purchaseDate"] = d.purchaseDate;

          const [saved] = await tx
            .update(purchaseReceipts)
            .set(patch)
            .where(and(eq(purchaseReceipts.shopId, shopId), eq(purchaseReceipts.id, purchaseId)))
            .returning();
          return saved;
        });

        return reply.status(200).send({ purchase: updated });
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        throw err;
      }
    }
  );

  app.post(
    "/api/v1/purchases/:purchaseId/void",
    { schema: { tags: ["Inventory"], summary: "Void a purchase receipt safely and reverse untouched stock + supplier ledger" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const purchaseId = ((request.params as { purchaseId?: string }).purchaseId ?? "").trim();
      if (!UUID_REGEX.test(purchaseId)) {
        return reply.status(400).send({ error: "Invalid purchaseId UUID", code: "INVALID_PURCHASE_ID" });
      }
      const reason = String((request.body as { reason?: string } | undefined)?.reason ?? "Manual purchase void").trim();
      const shopId = auth.shopId;

      try {
        const result = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const [receipt] = await tx
            .select()
            .from(purchaseReceipts)
            .where(and(eq(purchaseReceipts.shopId, shopId), eq(purchaseReceipts.id, purchaseId)))
            .limit(1);
          if (!receipt) throw new ApiHttpError(404, "PURCHASE_NOT_FOUND", "Purchase receipt not found");
          if (receipt.status === "VOIDED") {
            return { ok: true, id: receipt.id, status: "VOIDED" };
          }

          const businessDate = await computeShopBusinessDate(tx, shopId);

          // Reverse packed batches created by this purchase
          const receiptBatches = await tx
            .select()
            .from(inventoryBatches)
            .where(and(eq(inventoryBatches.shopId, shopId), eq(inventoryBatches.purchaseReceiptId, purchaseId)));
          for (const b of receiptBatches) {
            const rem = Number(b.qtyRemainingBase);
            if (rem < Number(b.qtyInitialBase)) {
              throw new ApiHttpError(
                409,
                "PURCHASE_PARTIALLY_CONSUMED",
                "Cannot void purchase because some stock from its batch has already been sold"
              );
            }
            if (rem > 0) {
              await tx
                .update(inventoryBatches)
                .set({ qtyRemainingBase: 0, status: "DEPLETED", updatedAt: new Date() })
                .where(and(eq(inventoryBatches.shopId, shopId), eq(inventoryBatches.id, b.id)));
              await tx.insert(stockMovements).values({
                shopId,
                productId: b.productId,
                batchId: b.id,
                purchaseReceiptId: purchaseId,
                movementType: "ADJUSTMENT",
                qtyDeltaBase: -rem,
                unitCostPaiseSnapshot: Number(b.costPricePaise),
                note: `Void purchase: ${reason}`
              });
            }
          }

          // Reverse loose bin additions logged on this purchase
          const pItems = await tx
            .select({
              productId: purchaseItems.productId,
              qtyBaseAdded: purchaseItems.qtyBaseAdded,
              costPerUnitPaise: purchaseItems.costPerUnitPaise,
              skuType: products.skuType
            })
            .from(purchaseItems)
            .innerJoin(
              products,
              and(eq(products.shopId, purchaseItems.shopId), eq(products.id, purchaseItems.productId))
            )
            .where(and(eq(purchaseItems.shopId, shopId), eq(purchaseItems.purchaseReceiptId, purchaseId)));
          for (const pi of pItems) {
            if (pi.skuType !== "loose") continue;
            await tx.execute(sql`
              SELECT id
              FROM loose_bins
              WHERE shop_id = ${shopId}::uuid AND product_id = ${pi.productId}::uuid
              FOR UPDATE
            `);
            const [bin] = await tx
              .select()
              .from(looseBins)
              .where(and(eq(looseBins.shopId, shopId), eq(looseBins.productId, pi.productId)))
              .limit(1);
            if (!bin || Number(bin.qtyRemainingBase) < Number(pi.qtyBaseAdded)) {
              throw new ApiHttpError(
                409,
                "PURCHASE_PARTIALLY_CONSUMED",
                "Cannot void purchase because some loose stock from this purchase has already been sold"
              );
            }
            await tx
              .update(looseBins)
              .set({ qtyRemainingBase: Number(bin.qtyRemainingBase) - Number(pi.qtyBaseAdded), updatedAt: new Date() })
              .where(and(eq(looseBins.shopId, shopId), eq(looseBins.id, bin.id)));
            await tx.insert(stockMovements).values({
              shopId,
              productId: pi.productId,
              looseBinId: bin.id,
              purchaseReceiptId: purchaseId,
              movementType: "ADJUSTMENT",
              qtyDeltaBase: -Number(pi.qtyBaseAdded),
              unitCostPaiseSnapshot: Number(pi.costPerUnitPaise),
              note: `Void purchase: ${reason}`
            });
          }

          await tx
            .update(purchaseItems)
            .set({ isVoided: true, updatedAt: new Date() })
            .where(and(eq(purchaseItems.shopId, shopId), eq(purchaseItems.purchaseReceiptId, purchaseId)));

          // Append VOID_REVERSAL supplier ledger entries
          const existingLedger = await tx
            .select()
            .from(ledgerEntries)
            .where(and(eq(ledgerEntries.shopId, shopId), eq(ledgerEntries.purchaseReceiptId, purchaseId)));
          for (const le of existingLedger) {
            await tx
              .insert(ledgerEntries)
              .values({
                shopId,
                partyType: "SUPPLIER",
                supplierId: le.supplierId,
                purchaseReceiptId: purchaseId,
                reversedEntryId: le.id,
                entryType: "VOID_REVERSAL",
                direction: le.direction === "CREDIT" ? "DEBIT" : "CREDIT",
                paymentMode: "ADJUSTMENT",
                amountPaise: Number(le.amountPaise),
                entryDate: businessDate,
                note: `Void reversal: ${reason}`
              })
              .onConflictDoNothing();
          }

          await tx
            .update(purchaseReceipts)
            .set({
              status: "VOIDED",
              voidedAt: new Date(),
              voidReason: reason,
              voidBusinessDate: businessDate,
              updatedAt: new Date()
            })
            .where(and(eq(purchaseReceipts.shopId, shopId), eq(purchaseReceipts.id, purchaseId)));

          return { ok: true, id: purchaseId, status: "VOIDED" };
        });

        return reply.status(200).send(result);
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
