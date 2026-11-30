import {
  inventoryBatches,
  ledgerEntries,
  looseBins,
  productAliases,
  products,
  purchaseReceipts,
  shops,
  stockMovements,
  suppliers,
  withShopTx,
  type DbHandle,
  type ProductRow
} from "@voicekhata/db";
import {
  CreatePurchaseRequestSchema,
  InventoryOverviewResponseSchema,
  ToggleSeasonalRequestSchema,
  UpdateProductMrpRequestSchema,
  transliterateIndicToLatin,
  type InventoryOverviewResponse
} from "@voicekhata/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  acquireIdempotencyRecord,
  addDaysIso,
  ApiHttpError,
  completeIdempotencyRecord,
  computeShopBusinessDate,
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
            qtyAddedBase: number;
            lineCostPaise: number;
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
              qtyAddedBase,
              lineCostPaise,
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
              await tx
                .update(products)
                .set({ costPricePaise: item.costPerSellUnitPaise })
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
            .select({ id: products.id, canonicalName: products.canonicalName })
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

          await tx
            .update(products)
            .set({ sellPricePaise })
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
}
