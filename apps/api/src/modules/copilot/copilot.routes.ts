import {
  dailyCopilotActions,
  priceHistory,
  products,
  shops,
  withShopTx,
  type DbHandle
} from "@voicekhata/db";
import {
  CopilotDailyResponseSchema,
  CopilotDecisionRequestSchema,
  CopilotProductAnalysisResponseSchema,
  formatBaseQty,
  formatPaiseAsRupees,
  inferUnitCategory,
  LocaleCodeSchema,
  type CopilotDailyResponse,
  type LocaleCode
} from "@voicekhata/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  ApiHttpError,
  computeShopBusinessDate,
  sendApiError
} from "../../lib/shop-math.js";
import type { UnifiedAiService } from "../ai/ai-service.js";
import { generateDailyCopilotForShop } from "./copilot-generator.js";

export interface CopilotRoutesDeps {
  dbHandle: DbHandle | null;
  aiService?: UnifiedAiService;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CopilotActionDto = CopilotDailyResponse["actions"][number];

interface LockedCopilotActionRow {
  id: string;
  action_type: "PRICE_ADVISORY" | "EXPIRY_CLEARANCE" | "RESTOCK_PO" | "OVERDUE_UDHAAR";
  status: "PENDING" | "APPROVED" | "DISMISSED" | "EXECUTED" | "EXPIRED";
  dedupe_key: string;
  product_id: string | null;
  batch_id: string | null;
  customer_id: string | null;
  payload: Record<string, unknown>;
  execution_result: Record<string, unknown> | null;
  resolved_at: Date | string | null;
  created_at: Date | string;
}

export async function registerCopilotRoutes(
  app: FastifyInstance,
  deps: CopilotRoutesDeps
): Promise<void> {
  app.get(
    "/api/v1/copilot/daily",
    {
      schema: {
        tags: ["Copilot"],
        summary: "Get or generate today's morning copilot advisories for shopkeeper review"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const shopId = auth.shopId;

      const response = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
        const runDate = await computeShopBusinessDate(tx, shopId);
        await generateDailyCopilotForShop(tx, shopId, runDate);

        const rows = await tx
          .select()
          .from(dailyCopilotActions)
          .where(
            and(
              eq(dailyCopilotActions.shopId, shopId),
              eq(dailyCopilotActions.runDate, runDate)
            )
          )
          .orderBy(asc(dailyCopilotActions.createdAt), asc(dailyCopilotActions.id));

        const actions: CopilotActionDto[] = rows.map((row) => ({
          id: row.id,
          actionType: row.actionType as CopilotActionDto["actionType"],
          status: row.status as CopilotActionDto["status"],
          dedupeKey: row.dedupeKey,
          productId: row.productId ?? null,
          batchId: row.batchId ?? null,
          customerId: row.customerId ?? null,
          payload: row.payload,
          executionResult: row.executionResult ?? null,
          resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString()
        }));

        return CopilotDailyResponseSchema.parse({
          runDate,
          actions
        });
      });

      return reply.status(200).send(response);
    }
  );

  app.post(
    "/api/v1/copilot/actions/:id/approve",
    {
      schema: {
        tags: ["Copilot"],
        summary: "Approve (and execute price/advisory update) or dismiss a pending copilot action"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const params = request.params as { id?: string };
      const actionId = params.id?.trim() ?? "";
      if (!UUID_REGEX.test(actionId)) {
        return reply.status(400).send({
          error: "Invalid copilot action id UUID",
          code: "INVALID_ACTION_ID"
        });
      }

      const parsed = CopilotDecisionRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid copilot decision request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const shopId = auth.shopId;

      try {
        const updatedAction = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const lockedRes = await tx.execute(sql`
            SELECT
              id,
              action_type,
              status,
              dedupe_key,
              product_id,
              batch_id,
              customer_id,
              payload,
              execution_result,
              resolved_at,
              created_at
            FROM daily_copilot_actions
            WHERE shop_id = ${shopId}::uuid
              AND id = ${actionId}::uuid
            FOR UPDATE
          `);

          const action = lockedRes.rows[0] as LockedCopilotActionRow | undefined;
          if (!action) {
            throw new ApiHttpError(
              404,
              "COPILOT_ACTION_NOT_FOUND",
              `Copilot action ${actionId} not found in this shop`
            );
          }

          if (action.status !== "PENDING") {
            throw new ApiHttpError(
              409,
              "COPILOT_ACTION_ALREADY_RESOLVED",
              `Copilot action ${actionId} is already ${action.status}`
            );
          }

          const now = new Date();
          let nextStatus: CopilotActionDto["status"];
          let executionResult: Record<string, unknown>;

          if (data.decision === "DISMISSED") {
            nextStatus = "DISMISSED";
            executionResult = {
              decision: "DISMISSED",
              actionType: action.action_type
            };
          } else {
            if (
              (action.action_type === "PRICE_ADVISORY" ||
                action.action_type === "EXPIRY_CLEARANCE") &&
              action.product_id
            ) {
              const payloadSuggested = action.payload["suggestedPricePaise"];
              const targetPricePaise =
                data.overridePricePaise ??
                (typeof payloadSuggested === "number" && Number.isFinite(payloadSuggested)
                  ? Math.round(payloadSuggested)
                  : undefined);

              if (targetPricePaise !== undefined && targetPricePaise > 0) {
                const [prodRow] = await tx
                  .select({
                    id: products.id,
                    sellPricePaise: products.sellPricePaise,
                    canonicalName: products.canonicalName
                  })
                  .from(products)
                  .where(and(eq(products.shopId, shopId), eq(products.id, action.product_id)))
                  .limit(1);

                if (!prodRow) {
                  throw new ApiHttpError(
                    404,
                    "PRODUCT_NOT_FOUND",
                    `Product ${action.product_id} not found for copilot price execution`
                  );
                }

                const previousSellPricePaise = Number(prodRow.sellPricePaise);
                if (previousSellPricePaise !== targetPricePaise) {
                  await tx.insert(priceHistory).values({
                    shopId,
                    productId: prodRow.id,
                    ...(auth.userId ? { changedByUserId: auth.userId } : {}),
                    priceType: "SELL_MRP",
                    oldPaise: previousSellPricePaise,
                    newPaise: targetPricePaise,
                    source: "COPILOT",
                    reason: `Copilot ${action.action_type} approved`
                  });
                }
                await tx
                  .update(products)
                  .set({ sellPricePaise: targetPricePaise, updatedAt: new Date() })
                  .where(and(eq(products.shopId, shopId), eq(products.id, prodRow.id)));

                nextStatus = "EXECUTED";
                executionResult = {
                  decision: "APPROVED",
                  actionType: action.action_type,
                  productId: prodRow.id,
                  canonicalName: prodRow.canonicalName,
                  previousSellPricePaise,
                  newSellPricePaise: targetPricePaise
                };
              } else {
                nextStatus = "APPROVED";
                executionResult = {
                  decision: "APPROVED",
                  actionType: action.action_type
                };
              }
            } else {
              nextStatus = "EXECUTED";
              executionResult = {
                decision: "APPROVED",
                actionType: action.action_type,
                ...(action.product_id ? { productId: action.product_id } : {}),
                ...(action.customer_id
                  ? { customerId: action.customer_id, reminderReady: true }
                  : {}),
                ...(action.batch_id ? { batchId: action.batch_id } : {})
              };
            }
          }

          const [updated] = await tx
            .update(dailyCopilotActions)
            .set({
              status: nextStatus,
              resolvedAt: now,
              executionResult
            })
            .where(
              and(
                eq(dailyCopilotActions.shopId, shopId),
                eq(dailyCopilotActions.id, actionId)
              )
            )
            .returning();

          if (!updated) {
            throw new Error(`Failed to update copilot action ${actionId}`);
          }

          const dto: CopilotActionDto = {
            id: updated.id,
            actionType: updated.actionType as CopilotActionDto["actionType"],
            status: updated.status as CopilotActionDto["status"],
            dedupeKey: updated.dedupeKey,
            productId: updated.productId ?? null,
            batchId: updated.batchId ?? null,
            customerId: updated.customerId ?? null,
            payload: updated.payload,
            executionResult: updated.executionResult ?? null,
            resolvedAt: updated.resolvedAt ? updated.resolvedAt.toISOString() : null,
            createdAt: updated.createdAt.toISOString()
          };

          return dto;
        });

        return reply.status(200).send({ action: updatedAction });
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
    "/api/v1/copilot/product-analysis/:productId",
    { schema: { tags: ["Copilot"], summary: "Dynamic AI & DB product pricing, velocity, and dead-stock analysis" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const productId = ((request.params as { productId?: string }).productId ?? "").trim();
      if (!UUID_REGEX.test(productId)) {
        return reply.status(400).send({ error: "Invalid productId UUID", code: "INVALID_PRODUCT_ID" });
      }
      const q = request.query as { lang?: string };
      const parsedLang = LocaleCodeSchema.safeParse(q.lang);

      try {
        const analysis = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
          const [shopRow] = await tx
            .select({ defaultLanguage: shops.defaultLanguage, name: shops.name })
            .from(shops)
            .where(eq(shops.id, auth.shopId))
            .limit(1);
          const targetLang: LocaleCode = parsedLang.success
            ? parsedLang.data
            : ((shopRow?.defaultLanguage as LocaleCode) ?? "en");

          const [prod] = await tx
            .select()
            .from(products)
            .where(and(eq(products.shopId, auth.shopId), eq(products.id, productId)))
            .limit(1);
          if (!prod) {
            throw new ApiHttpError(404, "PRODUCT_NOT_FOUND", `Product ${productId} not found`);
          }

          const availRes = await tx.execute(sql`
            SELECT CASE WHEN ${prod.skuType} = 'packed' THEN (
              SELECT COALESCE(SUM(qty_remaining_base), 0) FROM inventory_batches
              WHERE shop_id = ${auth.shopId}::uuid AND product_id = ${productId}::uuid AND status = 'ACTIVE'
            ) ELSE (
              SELECT COALESCE(SUM(qty_remaining_base), 0) FROM loose_bins
              WHERE shop_id = ${auth.shopId}::uuid AND product_id = ${productId}::uuid
            ) END::bigint AS avail
          `);
          const availableQtyBase = Math.max(
            0,
            Number((availRes.rows[0] as { avail?: number | string } | undefined)?.avail ?? 0)
          );

          const salesRes = await tx.execute(sql`
            SELECT
              COALESCE(SUM(ii.qty_base - ii.qty_returned_base) FILTER (WHERE i.created_at >= now() - interval '30 days'), 0)::bigint AS sold_30d_base,
              COALESCE(SUM(ROUND(ii.line_total_paise::numeric * (ii.qty_base - ii.qty_returned_base) / GREATEST(ii.qty_base, 1))) FILTER (WHERE i.created_at >= now() - interval '30 days'), 0)::bigint AS rev_30d_paise,
              EXTRACT(DAY FROM (now() - MAX(i.created_at)))::int AS days_since_last_sale
            FROM invoice_items ii
            INNER JOIN invoices i ON i.shop_id = ii.shop_id AND i.id = ii.invoice_id
            WHERE ii.shop_id = ${auth.shopId}::uuid
              AND ii.product_id = ${productId}::uuid
              AND i.status <> 'VOIDED'
          `);
          const salesRow = salesRes.rows[0] as
            | { sold_30d_base?: number | string; rev_30d_paise?: number | string; days_since_last_sale?: number | null }
            | undefined;
          const sold30dBase = Math.max(0, Number(salesRow?.sold_30d_base ?? 0));
          const rev30dPaise = Math.max(0, Number(salesRow?.rev_30d_paise ?? 0));
          const daysSinceLastSale =
            salesRow?.days_since_last_sale !== null && salesRow?.days_since_last_sale !== undefined
              ? Math.max(0, Number(salesRow.days_since_last_sale))
              : null;

          const sellUnitBaseQty = Math.max(1, Number(prod.sellUnitBaseQty));
          const costPaise = Math.max(0, Number(prod.costPricePaise));
          const sellPaise = Math.max(1, Number(prod.sellPricePaise));
          const sales30dUnits = Number((sold30dBase / sellUnitBaseQty).toFixed(2));
          const lockedCapitalPaise = Math.max(0, Math.round((availableQtyBase * costPaise) / sellUnitBaseQty));
          const currentMarginPct = Number((((sellPaise - costPaise) * 100) / sellPaise).toFixed(1));

          let classification: "DEAD_STOCK" | "SLOW_MOVING" | "HEALTHY" | "LOW_MARGIN" | "OUT_OF_STOCK" = "HEALTHY";
          let suggestedSellPricePaise = sellPaise;
          if (availableQtyBase === 0) {
            classification = "OUT_OF_STOCK";
          } else if (sold30dBase === 0) {
            classification = "DEAD_STOCK";
            // Recommend clearance markdown only above cost floor
            const floorPaise = Math.max(100, Math.round(costPaise * 1.05));
            suggestedSellPricePaise = sellPaise > floorPaise ? Math.max(floorPaise, Math.round(sellPaise * 0.92)) : sellPaise;
          } else if (sales30dUnits < 3) {
            classification = "SLOW_MOVING";
            const floorPaise = Math.max(100, Math.round(costPaise * 1.08));
            suggestedSellPricePaise = sellPaise > floorPaise ? Math.max(floorPaise, Math.round(sellPaise * 0.95)) : sellPaise;
          } else if (costPaise > 0 && currentMarginPct < 10) {
            classification = "LOW_MARGIN";
            suggestedSellPricePaise = Math.round(costPaise * 1.15);
          }

          const phRows = await tx
            .select()
            .from(priceHistory)
            .where(and(eq(priceHistory.shopId, auth.shopId), eq(priceHistory.productId, productId)))
            .orderBy(desc(priceHistory.createdAt))
            .limit(25);

          const baseUnit = (prod.baseUnit === "g" || prod.baseUnit === "ml" ? prod.baseUnit : "pcs") as "g" | "ml" | "pcs";
          const availableFormatted = formatBaseQty(availableQtyBase, baseUnit, prod.sellUnitName, sellUnitBaseQty);

          let headline = `Price & Stock Review: ${prod.canonicalName}`;
          let recommendationReason =
            classification === "DEAD_STOCK"
              ? `0 sales in 30 days with ${availableFormatted} (₹${formatPaiseAsRupees(lockedCapitalPaise)} locked capital). Consider a mild clearance discount above cost.`
              : classification === "SLOW_MOVING"
                ? `Only ${sales30dUnits} units sold in 30 days. Adjusting price to ₹${formatPaiseAsRupees(suggestedSellPricePaise)} can speed up turnover.`
                : classification === "LOW_MARGIN"
                  ? `Current margin is ${currentMarginPct}%. Increasing price toward ₹${formatPaiseAsRupees(suggestedSellPricePaise)} protects profitability.`
                  : classification === "OUT_OF_STOCK"
                    ? `Stock is depleted (0 ${prod.sellUnitName}). Restock soon based on recent demand.`
                    : `Steady movement (${sales30dUnits} units sold in 30 days, ${currentMarginPct}% margin). Keep current price competitive.`;

          let aiSummary = recommendationReason;
          let aiProvider = "rule-engine";

          if (deps.aiService) {
            const prompt = [
              `You are a practical retail pricing advisor for shop "${shopRow?.name ?? "M.U.N.I.M.J.I. Store"}".`,
              `Product: ${prod.canonicalName}. Available stock: ${availableFormatted}. Cost: ₹${formatPaiseAsRupees(costPaise)}. Current sell price: ₹${formatPaiseAsRupees(sellPaise)}. Margin: ${currentMarginPct}%. 30-day units sold: ${sales30dUnits}. Status: ${classification}. Suggested price: ₹${formatPaiseAsRupees(suggestedSellPricePaise)}.`,
              `Give a crisp 2-sentence actionable pricing & stock recommendation grounded strictly in these exact numbers. Write in ${targetLang === "hi" ? "Hindi (Devanagari)" : targetLang === "gu" ? "Gujarati (Gujarati script)" : "English"}.`
            ].join("\n");
            const aiText = await deps.aiService.generateText(prompt);
            if (aiText) {
              aiSummary = aiText.text;
              aiProvider = aiText.provider;
            }
          }

          if (targetLang !== "en" && deps.aiService) {
            const needBodyTranslation =
              aiProvider === "rule-engine" || (targetLang !== "hi" && targetLang !== "gu");
            const textsToTranslate = needBodyTranslation
              ? [headline, recommendationReason, aiSummary]
              : [headline];
            const tr = await deps.aiService.translateTexts({
              texts: textsToTranslate,
              targetLanguage: targetLang,
              contextDomain: "copilot"
            });
            headline = tr.translations[0] ?? headline;
            if (needBodyTranslation) {
              recommendationReason = tr.translations[1] ?? recommendationReason;
              aiSummary = tr.translations[2] ?? aiSummary;
            }
          }

          return CopilotProductAnalysisResponseSchema.parse({
            product: {
              id: prod.id,
              skuCode: prod.skuCode,
              canonicalName: prod.canonicalName,
              aliases: [],
              skuType: prod.skuType as "packed" | "loose",
              baseUnit,
              sellUnitName: prod.sellUnitName,
              sellUnitBaseQty,
              purchaseUnitName: prod.purchaseUnitName,
              conversionFactorBase: Number(prod.conversionFactorBase),
              sellPricePaise: sellPaise,
              costPricePaise: costPaise,
              gstRateBps: Number(prod.gstRateBps),
              isMrpInclusive: prod.isMrpInclusive,
              isFrequent: prod.isFrequent,
              isSeasonal: prod.isSeasonal,
              seasonalSnoozedUntil: prod.seasonalSnoozedUntil,
              freshnessWindowDays: prod.freshnessWindowDays,
              minThresholdBase: Number(prod.minThresholdBase),
              availableQtyBase,
              unitCategory: inferUnitCategory(baseUnit),
              isActive: prod.isActive
            },
            metrics: {
              availableQtyBase,
              availableFormatted,
              lockedCapitalPaise,
              sales30dUnits,
              sales30dRevenuePaise: rev30dPaise,
              daysSinceLastSale,
              currentMarginPct,
              suggestedSellPricePaise,
              classification
            },
            headline,
            aiSummary,
            recommendationReason,
            aiProvider,
            priceHistory: phRows.map((ph) => ({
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

        return reply.status(200).send(analysis);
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
