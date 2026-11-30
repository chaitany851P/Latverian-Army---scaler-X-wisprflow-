import {
  categories,
  productUnitPresets,
  shops,
  withShopTx,
  withSystemScope,
  type DbHandle
} from "@voicekhata/db";
import {
  BootstrapResponseSchema,
  inferUnitCategory,
  ShopOnboardingRequestSchema,
  ShopOnboardingResponseSchema,
  transliterateIndicToLatin,
  UpdateShopSettingsRequestSchema,
  type BootstrapProduct
} from "@voicekhata/shared";
import { asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { hashPin, normalizePhone, requireShopAuth, signAuthToken } from "../../lib/auth.js";
import {
  acquireIdempotencyRecord,
  ApiHttpError,
  completeIdempotencyRecord,
  computeCustomerRiskSummaries,
  computeShopBusinessDate,
  deterministicUuidFromKey,
  extractPgErrorCode,
  getOrOpenDailyRegister,
  hashRequestPayload,
  mapShopRowToSummary,
  normalizeShopSlug,
  sendApiError
} from "../../lib/shop-math.js";
import { seedStarterShopData } from "../../lib/shop-seeder.js";

export interface ShopsRoutesDeps {
  dbHandle: DbHandle | null;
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
  category_id: string | null;
  category_name: string | null;
  is_active: boolean;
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
      const normalizedPhone = data.ownerPhone ? normalizePhone(data.ownerPhone) : null;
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
        pin: data.pin ?? null,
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
              pinHash: data.pin ? hashPin(data.pin) : null,
              slug: normalizeShopSlug(data.slug?.trim() || data.name),
              openingCashPaise: data.openingCashPaise,
              timezone: data.timezone,
              coldStart: !data.seedDemoData,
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
          const { seededProductsCount, seededCustomersCount } = await seedStarterShopData(tx, {
            shopId,
            presetType: data.presetType,
            defaultLanguage: data.defaultLanguage,
            businessDate,
            seedDemoData: data.seedDemoData
          });

          await getOrOpenDailyRegister(tx, shopId, businessDate);

          const { token, expiresAt } = signAuthToken(shopId);
          const responseBody = ShopOnboardingResponseSchema.parse({
            shop: mapShopRowToSummary(createdShop),
            token,
            expiresAt,
            seededProductsCount,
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
              seededProductsCount,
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
              p.category_id,
              c.name AS category_name,
              p.is_active,
              COALESCE(
                array_agg(DISTINCT pa.alias_normalized) FILTER (WHERE pa.alias_normalized IS NOT NULL),
                '{}'
              ) AS aliases,
              CASE
                WHEN p.sku_type = 'packed' THEN COALESCE(b.batch_qty, 0)
                ELSE COALESCE(lb.qty_remaining_base, 0)
              END::bigint AS available_qty_base
            FROM products p
            LEFT JOIN categories c
              ON c.shop_id = p.shop_id AND c.id = p.category_id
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
            GROUP BY p.id, c.name, b.batch_qty, lb.qty_remaining_base
            ORDER BY p.is_frequent DESC, p.canonical_name ASC
          `);

          const presetRows = await tx
            .select()
            .from(productUnitPresets)
            .where(eq(productUnitPresets.shopId, auth.shopId))
            .orderBy(asc(productUnitPresets.sortOrder));
          const presetsByProduct = new Map<string, Array<{ id: string; label: string; qtyBase: number; unitName: string; sortOrder: number }>>();
          for (const pr of presetRows) {
            const list = presetsByProduct.get(pr.productId) ?? [];
            list.push({
              id: pr.id,
              label: pr.label,
              qtyBase: Number(pr.qtyBase),
              unitName: pr.unitName,
              sortOrder: pr.sortOrder
            });
            presetsByProduct.set(pr.productId, list);
          }

          const categoryRows = await tx
            .select({ id: categories.id, name: categories.name })
            .from(categories)
            .where(eq(categories.shopId, auth.shopId))
            .orderBy(asc(categories.name));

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
            availableQtyBase: Number(row.available_qty_base),
            categoryId: row.category_id ?? null,
            categoryName: row.category_name ?? null,
            unitCategory: inferUnitCategory(row.base_unit),
            isActive: row.is_active,
            unitPresets: presetsByProduct.get(row.id) ?? []
          }));

          const customerMap = await computeCustomerRiskSummaries(tx, auth.shopId, businessDate);
          const register = await getOrOpenDailyRegister(tx, auth.shopId, businessDate);

          return BootstrapResponseSchema.parse({
            shop: mapShopRowToSummary(shopRow),
            products: mappedProducts,
            customers: Array.from(customerMap.values()),
            register,
            categories: categoryRows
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

  app.get(
    "/api/v1/shops/check-slug",
    { schema: { tags: ["Shops"], summary: "Check whether a shop handle slug is available" } },
    async (request, reply) => {
      if (!deps.dbHandle) {
        return reply.status(503).send({ error: "Database is not configured", code: "DB_UNAVAILABLE" });
      }
      const raw = String((request.query as { slug?: string }).slug ?? "").trim();
      const normalized = normalizeShopSlug(raw);
      if (normalized.length < 2) {
        return reply.status(200).send({
          slug: normalized,
          available: false
        });
      }
      const found = await withSystemScope(deps.dbHandle.db, async (tx) => {
        const [row] = await tx
          .select({ id: shops.id })
          .from(shops)
          .where(eq(shops.slug, normalized))
          .limit(1);
        return row ?? null;
      });
      return reply.status(200).send({
        slug: normalized,
        available: found === null
      });
    }
  );

  app.patch(
    "/api/v1/shops/settings",
    { schema: { tags: ["Shops"], summary: "Update shop profile, identity slug, custom domain, and Galla rules" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const parsed = UpdateShopSettingsRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid shop settings payload",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const d = parsed.data;
      try {
        const updatedShop = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
          const patch: Record<string, unknown> = { updatedAt: new Date() };
          if (d.name !== undefined) patch["name"] = d.name.trim();
          if (d.slug !== undefined) patch["slug"] = normalizeShopSlug(d.slug);
          if (d.customDomain !== undefined) {
            patch["customDomain"] = d.customDomain ? d.customDomain.trim().toLowerCase() : null;
          }
          if (d.defaultLanguage !== undefined) patch["defaultLanguage"] = d.defaultLanguage;
          if (d.timezone !== undefined) patch["timezone"] = d.timezone.trim();
          if (d.gstMode !== undefined) patch["gstMode"] = d.gstMode;
          if (d.gstin !== undefined) patch["gstin"] = d.gstin ? d.gstin.trim().toUpperCase() : null;
          if (d.upiVpa !== undefined) patch["upiVpa"] = d.upiVpa ? d.upiVpa.trim() : null;
          if (d.openingCashPaise !== undefined) patch["openingCashPaise"] = d.openingCashPaise;
          if (d.expiryAlertDays !== undefined) patch["expiryAlertDays"] = d.expiryAlertDays;
          if (d.gallaResetMode !== undefined) patch["gallaResetMode"] = d.gallaResetMode;
          if (d.gallaCustomResetPaise !== undefined) patch["gallaCustomResetPaise"] = d.gallaCustomResetPaise;
          if (d.gallaMinThresholdPaise !== undefined) patch["gallaMinThresholdPaise"] = d.gallaMinThresholdPaise;
          if (d.settings !== undefined) patch["settings"] = d.settings;

          const [row] = await tx
            .update(shops)
            .set(patch)
            .where(eq(shops.id, auth.shopId))
            .returning();

          if (!row) {
            throw new ApiHttpError(404, "SHOP_NOT_FOUND", "Authenticated shop not found");
          }
          return row;
        });

        return reply.status(200).send({
          shop: mapShopRowToSummary(updatedShop)
        });
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        const pgCode = extractPgErrorCode(err);
        if (pgCode === "23505") {
          return reply.status(409).send({
            error: "Shop slug or custom domain is already in use",
            code: "SLUG_CONFLICT"
          });
        }
        if (pgCode === "23514") {
          return reply.status(400).send({
            error: "Invalid slug, domain, GSTIN, or UPI format",
            code: "CHECK_CONSTRAINT_FAILED"
          });
        }
        throw err;
      }
    }
  );
}
