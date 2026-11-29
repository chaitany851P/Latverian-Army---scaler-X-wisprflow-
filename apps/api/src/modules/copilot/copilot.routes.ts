import {
  dailyCopilotActions,
  products,
  withShopTx,
  type DbHandle
} from "@voicekhata/db";
import {
  CopilotDailyResponseSchema,
  CopilotDecisionRequestSchema,
  type CopilotDailyResponse
} from "@voicekhata/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  ApiHttpError,
  computeShopBusinessDate,
  sendApiError
} from "../../lib/shop-math.js";
import { generateDailyCopilotForShop } from "./copilot-generator.js";

export interface CopilotRoutesDeps {
  dbHandle: DbHandle | null;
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
                await tx
                  .update(products)
                  .set({ sellPricePaise: targetPricePaise })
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
}
