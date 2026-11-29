import {
  customerAliases,
  customers,
  inventoryBatches,
  ledgerEntries,
  looseBins,
  productAliases,
  products,
  shops,
  stockMovements,
  suppliers,
  withShopTx,
  type DbHandle
} from "@voicekhata/db";
import {
  BootstrapResponseSchema,
  getCatalogForPreset,
  ShopOnboardingRequestSchema,
  ShopOnboardingResponseSchema,
  STARTER_CUSTOMERS,
  transliterateIndicToLatin,
  type BootstrapProduct,
  type SeedSku
} from "@voicekhata/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { hashPin, normalizePhone, requireShopAuth, signAuthToken } from "../../lib/auth.js";
import {
  acquireIdempotencyRecord,
  addDaysIso,
  ApiHttpError,
  completeIdempotencyRecord,
  computeCustomerRiskSummaries,
  computeShopBusinessDate,
  deterministicUuidFromKey,
  extractPgErrorCode,
  getOrOpenDailyRegister,
  hashRequestPayload,
  mapShopRowToSummary,
  sendApiError
} from "../../lib/shop-math.js";

export interface ShopsRoutesDeps {
  dbHandle: DbHandle | null;
}

function resolveProductUnits(sku: SeedSku): {
  baseUnit: "g" | "ml" | "pcs";
  sellUnitBaseQty: number;
  purchaseUnitName: string;
  conversionFactorBase: number;
  freshnessWindowDays: number | null;
  minThresholdBase: number;
} {
  if (sku.skuType === "loose") {
    const isLitre = sku.unitLabel.toLowerCase().includes("l");
    const baseUnit: "g" | "ml" = isLitre ? "ml" : "g";
    const sellUnitBaseQty = Math.max(1, Math.round(sku.baseMultiplier));
    let freshnessWindowDays = 120;
    if (sku.skuId.includes("ATTA")) {
      freshnessWindowDays = 35;
    } else if (
      sku.skuId.includes("POTATO") ||
      sku.skuId.includes("TOMATO") ||
      sku.skuId.includes("ONION")
    ) {
      freshnessWindowDays = 10;
    }
    return {
      baseUnit,
      sellUnitBaseQty,
      purchaseUnitName: "bori",
      conversionFactorBase: 50_000,
      freshnessWindowDays,
      minThresholdBase: 5_000
    };
  }

  return {
    baseUnit: "pcs",
    sellUnitBaseQty: 1,
    purchaseUnitName: "peti",
    conversionFactorBase: 12,
    freshnessWindowDays: null,
    minThresholdBase: 5
  };
}

interface RawBootstrapProductRow {
  id: string;
  sku_code: string | null;
  canonical_name: string;
  sku_type: "packed" | "loose";
  base_unit: "g" | "ml" | "pcs";
  sell_unit_name: string;
  sell_unit_base_qty: number;
  purchase_unit_name: string | null;
  conversion_factor_base: number;
  sell_price_paise: number;
  cost_price_paise: number;
  gst_rate_bps: number;
  is_mrp_inclusive: boolean;
  is_frequent: boolean;
  is_seasonal: boolean;
  seasonal_snoozed_until: string | null;
  freshness_window_days: number | null;
  min_threshold_base: number;
  aliases: string[] | null;
  available_qty_base: number | string;
}

export async function registerShopsRoutes(app: FastifyInstance, deps: ShopsRoutesDeps): Promise<void> {
  app.post(
    "/api/v1/shops/onboarding",
    {
      schema: {
        tags: ["Shops"],
        summary: "Idempotently create and seed a new store preset, SKUs, aliases, and optional demo stock/khata"
      }
    },
    async (request, reply) => {
      if (!deps.dbHandle) {
        return reply.status(503).send({
          error: "Database is not configured",
          code: "DB_UNAVAILABLE"
        });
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

      const parsed = ShopOnboardingRequestSchema.safeParse(rawBody);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid onboarding request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const normalizedPhone = normalizePhone(data.ownerPhone);
      const trimmedUpi = data.upiVpa?.trim() || null;
      const trimmedGstin = data.gstin?.trim().toUpperCase() || null;
      const shopId = deterministicUuidFromKey("shop-onboarding", data.idempotencyKey);
      const requestHash = hashRequestPayload({
        name: data.name.trim(),
        presetType: data.presetType,
        defaultLanguage: data.defaultLanguage,
        gstMode: data.gstMode,
        upiVpa: trimmedUpi,
        gstin: trimmedGstin,
        ownerPhone: normalizedPhone,
        pin: data.pin,
        openingCashPaise: data.openingCashPaise,
        seedDemoData: data.seedDemoData
      });

      try {
        const result = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const [existingShop] = await tx
            .select()
            .from(shops)
            .where(eq(shops.id, shopId))
            .limit(1);

          if (existingShop) {
            const idem = await acquireIdempotencyRecord(tx, {
              shopId,
              idempotencyKey: data.idempotencyKey,
              intent: "ONBOARDING",
              requestHash
            });

            if (idem.kind === "CONFLICT_HASH_MISMATCH") {
              throw new ApiHttpError(
                422,
                "IDEMPOTENCY_CONFLICT",
                "Idempotency key already used with different onboarding payload"
              );
            }
            if (idem.kind === "IN_PROGRESS") {
              throw new ApiHttpError(
                409,
                "IDEMPOTENCY_IN_PROGRESS",
                "Onboarding for this idempotency key is already in progress"
              );
            }
            if (idem.kind === "REPLAY") {
              const { token, expiresAt } = signAuthToken(shopId);
              const cached = idem.responseBody as {
                seededProductsCount?: number;
                seededCustomersCount?: number;
              };
              const replayPayload = ShopOnboardingResponseSchema.parse({
                shop: mapShopRowToSummary(existingShop),
                token,
                expiresAt,
                seededProductsCount: Number(cached.seededProductsCount ?? 0),
                seededCustomersCount: Number(cached.seededCustomersCount ?? 0),
                idempotentReplay: true
              });
              return { statusCode: 200, body: replayPayload };
            }
          }

          const insertedShops = await tx
            .insert(shops)
            .values({
              id: shopId,
              name: data.name.trim(),
              presetType: data.presetType,
              defaultLanguage: data.defaultLanguage,
              gstMode: data.gstMode,
              upiVpa: trimmedUpi,
              gstin: trimmedGstin,
              ownerPhone: normalizedPhone,
              pinHash: hashPin(data.pin),
              openingCashPaise: data.openingCashPaise,
              isOnboarded: true,
              onboardedAt: new Date()
            })
            .returning();

          const createdShop = insertedShops[0];
          if (!createdShop) {
            throw new Error("Failed to insert shop");
          }

          const idem = await acquireIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            intent: "ONBOARDING",
            requestHash
          });
          if (idem.kind !== "ACQUIRED") {
            throw new ApiHttpError(
              409,
              "IDEMPOTENCY_IN_PROGRESS",
              "Onboarding idempotency state conflicted"
            );
          }

          const businessDate = await computeShopBusinessDate(tx, shopId);

          const [defaultSupplier] = await tx
            .insert(suppliers)
            .values({
              shopId,
              name: "Local Wholesale Mandi",
              nameNormalized: "local wholesale mandi",
              leadTimeDays: 2,
              isActive: true
            })
            .returning({ id: suppliers.id });

          if (!defaultSupplier) {
            throw new Error("Failed to create default supplier");
          }

          const catalog = getCatalogForPreset(data.presetType);
          const insertedProducts: Array<{
            id: string;
            sku: SeedSku;
            costPricePaise: number;
            sellPricePaise: number;
          }> = [];

          for (let i = 0; i < catalog.length; i += 1) {
            const sku = catalog[i];
            if (!sku) continue;
            const units = resolveProductUnits(sku);
            const costPricePaise = Math.round(sku.sellPricePaise * 0.8);
            const canonicalNorm = transliterateIndicToLatin(sku.canonicalName) || sku.skuId.toLowerCase();

            const [createdProduct] = await tx
              .insert(products)
              .values({
                shopId,
                supplierId: defaultSupplier.id,
                skuCode: sku.skuId,
                canonicalName: sku.canonicalName,
                canonicalNameNormalized: canonicalNorm,
                skuType: sku.skuType,
                baseUnit: units.baseUnit,
                sellUnitName: sku.unitLabel,
                sellUnitBaseQty: units.sellUnitBaseQty,
                purchaseUnitName: units.purchaseUnitName,
                conversionFactorBase: units.conversionFactorBase,
                sellPricePaise: sku.sellPricePaise,
                costPricePaise,
                gstRateBps: Math.round(sku.gstPercent * 100),
                isMrpInclusive: sku.isMrpInclusive,
                freshnessWindowDays: units.freshnessWindowDays,
                minThresholdBase: units.minThresholdBase,
                isFrequent: i < 8,
                isActive: true
              })
              .returning({ id: products.id });

            if (!createdProduct) {
              throw new Error(`Failed to insert starter product ${sku.skuId}`);
            }

            insertedProducts.push({
              id: createdProduct.id,
              sku,
              costPricePaise,
              sellPricePaise: sku.sellPricePaise
            });

            const seenAliases = new Set<string>();
            const aliasRows: Array<{
              shopId: string;
              productId: string;
              aliasText: string;
              aliasNormalized: string;
              languageCode: string;
            }> = [];

            for (const rawAlias of sku.aliases) {
              const trimmedAlias = rawAlias.trim();
              const normalizedAlias = transliterateIndicToLatin(trimmedAlias);
              if (!trimmedAlias || !normalizedAlias || seenAliases.has(normalizedAlias)) {
                continue;
              }
              seenAliases.add(normalizedAlias);
              aliasRows.push({
                shopId,
                productId: createdProduct.id,
                aliasText: trimmedAlias,
                aliasNormalized: normalizedAlias,
                languageCode: data.defaultLanguage
              });
            }

            if (aliasRows.length > 0) {
              await tx.insert(productAliases).values(aliasRows);
            }
          }

          const packedItems = insertedProducts.filter((p) => p.sku.skuType === "packed");
          const looseItems = insertedProducts.filter((p) => p.sku.skuType === "loose");

          for (let i = 0; i < looseItems.length; i += 1) {
            const item = looseItems[i];
            if (!item) continue;
            const openingQty = data.seedDemoData ? 25_000 : 0;
            const isFallbackAgedDeadStock =
              data.seedDemoData && packedItems.length < 2 && i === looseItems.length - 1;
            const agedTimestamp = isFallbackAgedDeadStock
              ? new Date(Date.now() - 40 * 86_400_000)
              : new Date();

            const [createdBin] = await tx
              .insert(looseBins)
              .values({
                shopId,
                productId: item.id,
                qtyRemainingBase: openingQty,
                lastRestockedAt: agedTimestamp,
                binLastEmptiedAt: agedTimestamp
              })
              .returning({ id: looseBins.id });

            if (createdBin && openingQty > 0) {
              await tx.insert(stockMovements).values({
                shopId,
                productId: item.id,
                looseBinId: createdBin.id,
                movementType: "OPENING_STOCK",
                qtyDeltaBase: openingQty,
                unitCostPaiseSnapshot: item.costPricePaise,
                note: "Opening demo loose bin stock",
                createdAt: agedTimestamp
              });
            }
          }

          let seededCustomersCount = 0;

          if (data.seedDemoData) {
            for (let i = 0; i < packedItems.length; i += 1) {
              const item = packedItems[i];
              if (!item) continue;

              const isNearExpiry = i === 0;
              const isDeadStock = packedItems.length >= 2 && i === packedItems.length - 1;
              const qtyBase = isDeadStock ? 15 : isNearExpiry ? 12 : 24;
              const expiryDate = isNearExpiry
                ? addDaysIso(businessDate, 3)
                : isDeadStock
                  ? addDaysIso(businessDate, 180)
                  : addDaysIso(businessDate, 90);
              const receivedAt = isDeadStock
                ? new Date(Date.now() - 40 * 86_400_000)
                : new Date();
              const batchNo = isNearExpiry
                ? "EXP-SOON-01"
                : isDeadStock
                  ? "DEAD-STOCK-01"
                  : "OPENING-01";

              const [createdBatch] = await tx
                .insert(inventoryBatches)
                .values({
                  shopId,
                  productId: item.id,
                  batchNo,
                  qtyInitialBase: qtyBase,
                  qtyRemainingBase: qtyBase,
                  costPricePaise: item.costPricePaise,
                  mrpPaise: item.sellPricePaise,
                  expiryDate,
                  status: "ACTIVE",
                  receivedAt
                })
                .returning({ id: inventoryBatches.id });

              if (createdBatch) {
                await tx.insert(stockMovements).values({
                  shopId,
                  productId: item.id,
                  batchId: createdBatch.id,
                  movementType: "OPENING_STOCK",
                  qtyDeltaBase: qtyBase,
                  unitCostPaiseSnapshot: item.costPricePaise,
                  note: "Opening demo batch stock",
                  createdAt: receivedAt
                });
              }
            }

            for (const seedCust of STARTER_CUSTOMERS) {
              const isRed = seedCust.riskTier === "RED";
              const isAmber = seedCust.riskTier === "AMBER";
              const creditLimitPaise = isAmber ? 50_000 : 200_000;
              const billingCycleDay = seedCust.riskTier === "GREEN" ? 5 : null;
              const displayNorm =
                transliterateIndicToLatin(seedCust.displayName) || seedCust.customerId.toLowerCase();

              const [createdCustomer] = await tx
                .insert(customers)
                .values({
                  shopId,
                  customerCode: seedCust.customerId,
                  displayName: seedCust.displayName,
                  displayNameNormalized: displayNorm,
                  preferredLang: data.defaultLanguage,
                  creditLimitPaise,
                  billingCycleDay,
                  isActive: true
                })
                .returning({ id: customers.id });

              if (!createdCustomer) {
                throw new Error(`Failed to insert starter customer ${seedCust.customerId}`);
              }
              seededCustomersCount += 1;

              const seenCustAliases = new Set<string>();
              const custAliasRows: Array<{
                shopId: string;
                customerId: string;
                aliasText: string;
                aliasNormalized: string;
              }> = [];
              for (const rawAlias of seedCust.aliases) {
                const trimmedAlias = rawAlias.trim();
                const normAlias = transliterateIndicToLatin(trimmedAlias);
                if (!trimmedAlias || !normAlias || seenCustAliases.has(normAlias)) {
                  continue;
                }
                seenCustAliases.add(normAlias);
                custAliasRows.push({
                  shopId,
                  customerId: createdCustomer.id,
                  aliasText: trimmedAlias,
                  aliasNormalized: normAlias
                });
              }
              if (custAliasRows.length > 0) {
                await tx.insert(customerAliases).values(custAliasRows);
              }

              if (seedCust.previousBalancePaise > 0) {
                const entryDate = isRed
                  ? addDaysIso(businessDate, -25)
                  : isAmber
                    ? addDaysIso(businessDate, -5)
                    : businessDate;
                const dueDate = isRed
                  ? addDaysIso(businessDate, -10)
                  : isAmber
                    ? addDaysIso(businessDate, 2)
                    : addDaysIso(businessDate, 15);

                await tx.insert(ledgerEntries).values({
                  shopId,
                  partyType: "CUSTOMER",
                  customerId: createdCustomer.id,
                  txIdempotencyKey: `onboard-seed:${shopId}:${seedCust.customerId}`,
                  entrySeq: 1,
                  entryType: "SALE_DEBIT",
                  direction: "DEBIT",
                  paymentMode: "CREDIT",
                  amountPaise: seedCust.previousBalancePaise,
                  entryDate,
                  dueDate,
                  note: "Opening demo khata balance"
                });
              }
            }
          }

          await getOrOpenDailyRegister(tx, shopId, businessDate);

          const { token, expiresAt } = signAuthToken(shopId);
          const responseBody = ShopOnboardingResponseSchema.parse({
            shop: mapShopRowToSummary(createdShop),
            token,
            expiresAt,
            seededProductsCount: insertedProducts.length,
            seededCustomersCount,
            idempotentReplay: false
          });

          await completeIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            targetTable: "shops",
            targetId: shopId,
            responseStatus: 200,
            responseBody: {
              shopId,
              seededProductsCount: insertedProducts.length,
              seededCustomersCount
            }
          });

          return { statusCode: 201, body: responseBody };
        });

        return reply.status(result.statusCode).send(result.body);
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        const pgCode = extractPgErrorCode(err);
        if (pgCode === "23505") {
          const pgObj = err as { constraint?: string; cause?: { constraint?: string } };
          const constraint = pgObj.constraint ?? pgObj.cause?.constraint ?? "";
          if (constraint === "shops_pkey" || constraint === "uq_idempotency_shop_key") {
            const retryReplay = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
              const [existingShop] = await tx
                .select()
                .from(shops)
                .where(eq(shops.id, shopId))
                .limit(1);
              if (!existingShop) return null;
              const idem = await acquireIdempotencyRecord(tx, {
                shopId,
                idempotencyKey: data.idempotencyKey,
                intent: "ONBOARDING",
                requestHash
              });
              if (idem.kind === "CONFLICT_HASH_MISMATCH") {
                throw new ApiHttpError(
                  422,
                  "IDEMPOTENCY_CONFLICT",
                  "Idempotency key already used with different onboarding payload"
                );
              }
              if (idem.kind === "IN_PROGRESS") {
                throw new ApiHttpError(
                  409,
                  "IDEMPOTENCY_IN_PROGRESS",
                  "Onboarding for this idempotency key is already in progress"
                );
              }
              if (idem.kind === "REPLAY") {
                const { token, expiresAt } = signAuthToken(shopId);
                const cached = idem.responseBody as {
                  seededProductsCount?: number;
                  seededCustomersCount?: number;
                };
                return ShopOnboardingResponseSchema.parse({
                  shop: mapShopRowToSummary(existingShop),
                  token,
                  expiresAt,
                  seededProductsCount: Number(cached.seededProductsCount ?? 0),
                  seededCustomersCount: Number(cached.seededCustomersCount ?? 0),
                  idempotentReplay: true
                });
              }
              return null;
            });
            if (retryReplay) {
              return reply.status(200).send(retryReplay);
            }
          }
          return reply.status(409).send({
            error: "Owner phone number is already registered to another shop",
            code: "PHONE_ALREADY_EXISTS"
          });
        }
        if (pgCode === "23514") {
          const pgObj = err as { constraint?: string; cause?: { constraint?: string }; detail?: string };
          const constraint = pgObj.constraint ?? pgObj.cause?.constraint ?? "unknown";
          return reply.status(400).send({
            error: `Database check constraint failed (${constraint})`,
            code: "CHECK_CONSTRAINT_FAILED",
            constraint
          });
        }
        throw err;
      }
    }
  );

  app.get(
    "/api/v1/bootstrap",
    {
      schema: {
        tags: ["Shops"],
        summary: "Sync active shop profile, products with live stock, customers with risk tiers, and today's cash register"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      try {
        const payload = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
          const [shopRow] = await tx
            .select()
            .from(shops)
            .where(eq(shops.id, auth.shopId))
            .limit(1);

          if (!shopRow) {
            throw new ApiHttpError(404, "SHOP_NOT_FOUND", "Authenticated shop not found");
          }

          const businessDate = await computeShopBusinessDate(tx, auth.shopId);

          const productRes = await tx.execute(sql`
            SELECT
              p.id,
              p.sku_code,
              p.canonical_name,
              p.sku_type,
              p.base_unit,
              p.sell_unit_name,
              p.sell_unit_base_qty,
              p.purchase_unit_name,
              p.conversion_factor_base,
              p.sell_price_paise,
              p.cost_price_paise,
              p.gst_rate_bps,
              p.is_mrp_inclusive,
              p.is_frequent,
              p.is_seasonal,
              to_char(p.seasonal_snoozed_until, 'YYYY-MM-DD') AS seasonal_snoozed_until,
              p.freshness_window_days,
              p.min_threshold_base,
              COALESCE(
                array_agg(DISTINCT pa.alias_normalized) FILTER (WHERE pa.alias_normalized IS NOT NULL),
                '{}'
              ) AS aliases,
              CASE
                WHEN p.sku_type = 'packed' THEN COALESCE(b.batch_qty, 0)
                ELSE COALESCE(lb.qty_remaining_base, 0)
              END::bigint AS available_qty_base
            FROM products p
            LEFT JOIN product_aliases pa
              ON pa.shop_id = p.shop_id AND pa.product_id = p.id
            LEFT JOIN (
              SELECT shop_id, product_id, SUM(qty_remaining_base)::bigint AS batch_qty
              FROM inventory_batches
              WHERE shop_id = ${auth.shopId}::uuid AND status = 'ACTIVE' AND qty_remaining_base > 0
              GROUP BY shop_id, product_id
            ) b
              ON b.shop_id = p.shop_id AND b.product_id = p.id
            LEFT JOIN loose_bins lb
              ON lb.shop_id = p.shop_id AND lb.product_id = p.id
            WHERE p.shop_id = ${auth.shopId}::uuid AND p.is_active = true
            GROUP BY p.id, b.batch_qty, lb.qty_remaining_base
            ORDER BY p.is_frequent DESC, p.canonical_name ASC
          `);

          const rawProducts = productRes.rows as unknown as RawBootstrapProductRow[];
          const mappedProducts: BootstrapProduct[] = rawProducts.map((row) => ({
            id: row.id,
            skuCode: row.sku_code ?? null,
            canonicalName: row.canonical_name,
            aliases:
              row.aliases && row.aliases.length > 0
                ? row.aliases
                : [transliterateIndicToLatin(row.canonical_name)].filter((a) => a.length > 0),
            skuType: row.sku_type,
            baseUnit: row.base_unit,
            sellUnitName: row.sell_unit_name,
            sellUnitBaseQty: Number(row.sell_unit_base_qty),
            purchaseUnitName: row.purchase_unit_name ?? null,
            conversionFactorBase: Number(row.conversion_factor_base),
            sellPricePaise: Number(row.sell_price_paise),
            costPricePaise: Number(row.cost_price_paise),
            gstRateBps: Number(row.gst_rate_bps),
            isMrpInclusive: row.is_mrp_inclusive,
            isFrequent: row.is_frequent,
            isSeasonal: row.is_seasonal,
            seasonalSnoozedUntil: row.seasonal_snoozed_until ?? null,
            freshnessWindowDays:
              row.freshness_window_days !== null ? Number(row.freshness_window_days) : null,
            minThresholdBase: Number(row.min_threshold_base),
            availableQtyBase: Number(row.available_qty_base)
          }));

          const customerMap = await computeCustomerRiskSummaries(tx, auth.shopId, businessDate);
          const register = await getOrOpenDailyRegister(tx, auth.shopId, businessDate);

          return BootstrapResponseSchema.parse({
            shop: mapShopRowToSummary(shopRow),
            products: mappedProducts,
            customers: Array.from(customerMap.values()),
            register
          });
        });

        return reply.status(200).send(payload);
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
