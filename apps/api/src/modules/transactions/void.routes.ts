import {
  inventoryBatches,
  invoiceItems,
  invoices,
  ledgerEntries,
  looseBins,
  stockMovements,
  type DbHandle
} from "@voicekhata/db";
import {
  VoidInvoiceRequestSchema,
  VoidInvoiceResponseSchema,
  type VoidInvoiceResponse
} from "@voicekhata/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  acquireIdempotencyRecord,
  ApiHttpError,
  assertRegisterOpen,
  completeIdempotencyRecord,
  computeShopBusinessDate,
  hashRequestPayload,
  sendApiError
} from "../../lib/shop-math.js";

export interface VoidRoutesDeps {
  dbHandle: DbHandle | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LockedInvoiceRow {
  id: string;
  customer_id: string | null;
  bill_number: string;
  status: "COMMITTED" | "PARTIALLY_RETURNED" | "VOIDED";
  total_paise: number | string;
  cash_paid_paise: number | string;
  upi_paid_paise: number | string;
  udhaar_paise: number | string;
  change_returned_paise: number | string;
  void_refund_cash_paise: number | string;
  void_refund_upi_paise: number | string;
}

interface LockedInvoiceItemRow {
  id: string;
  line_no: number;
  product_id: string | null;
  is_adhoc: boolean;
  qty_base: number | string;
  qty_returned_base: number | string;
  line_total_paise: number | string;
}

interface MovementHistoryRow {
  id: string;
  product_id: string;
  batch_id: string | null;
  loose_bin_id: string | null;
  invoice_item_id: string | null;
  movement_type: string;
  qty_delta_base: number | string;
  unit_cost_paise_snapshot: number | string;
}

interface LockedBatchForRestore {
  id: string;
  qtyRemainingBase: number;
  qtyInitialBase: number;
  status: string;
}

interface LockedBinForRestore {
  id: string;
  qtyRemainingBase: number;
}

export async function registerVoidRoutes(app: FastifyInstance, deps: VoidRoutesDeps): Promise<void> {
  app.post(
    "/api/v1/invoices/:id/void",
    {
      schema: {
        tags: ["Transactions"],
        summary: "Full void or partial item return with FEFO/bin stock restore and append-only ledger reversal"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const params = request.params as { id?: string };
      const invoiceId = params.id?.trim() ?? "";
      if (!UUID_REGEX.test(invoiceId)) {
        return reply.status(400).send({
          error: "Invalid invoice id UUID",
          code: "INVALID_INVOICE_ID"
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

      const parsed = VoidInvoiceRequestSchema.safeParse(rawBody);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid void/return request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const isPartialReturn = Boolean(data.returnItems && data.returnItems.length > 0);
      const idemIntent = isPartialReturn ? "RETURN" : "VOID";
      const requestHash = hashRequestPayload({
        invoiceId,
        reason: data.reason.trim(),
        returnItems: data.returnItems ?? null
      });
      const shopId = auth.shopId;

      try {
        const result = await deps.dbHandle.db.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('app.current_shop_id', ${shopId}, true)`);
          await tx.execute(sql`SET LOCAL statement_timeout = '10000'`);
          await tx.execute(sql`SET LOCAL lock_timeout = '3000'`);

          const idem = await acquireIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            intent: idemIntent,
            requestHash
          });

          if (idem.kind === "CONFLICT_HASH_MISMATCH") {
            throw new ApiHttpError(
              422,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key already used with a different void/return payload"
            );
          }
          if (idem.kind === "IN_PROGRESS") {
            throw new ApiHttpError(
              409,
              "IDEMPOTENCY_IN_PROGRESS",
              "Void/return request with this idempotency key is already in progress"
            );
          }
          if (idem.kind === "REPLAY") {
            const replayed = VoidInvoiceResponseSchema.parse({
              ...idem.responseBody,
              idempotentReplay: true
            });
            return { statusCode: idem.responseStatus, body: replayed };
          }

          const businessDate = await computeShopBusinessDate(tx, shopId);
          await assertRegisterOpen(tx, shopId, businessDate);

          const invRes = await tx.execute(sql`
            SELECT
              id,
              customer_id,
              bill_number,
              status,
              total_paise,
              cash_paid_paise,
              upi_paid_paise,
              udhaar_paise,
              change_returned_paise,
              void_refund_cash_paise,
              void_refund_upi_paise
            FROM invoices
            WHERE shop_id = ${shopId}::uuid
              AND id = ${invoiceId}::uuid
            FOR UPDATE
          `);

          const invRow = invRes.rows[0] as LockedInvoiceRow | undefined;
          if (!invRow) {
            throw new ApiHttpError(404, "INVOICE_NOT_FOUND", `Invoice ${invoiceId} not found`);
          }
          if (invRow.status === "VOIDED") {
            throw new ApiHttpError(
              409,
              "INVOICE_ALREADY_VOIDED",
              `Invoice ${invRow.bill_number} is already voided`
            );
          }

          const itemsRes = await tx.execute(sql`
            SELECT
              id,
              line_no,
              product_id,
              is_adhoc,
              qty_base,
              qty_returned_base,
              line_total_paise
            FROM invoice_items
            WHERE shop_id = ${shopId}::uuid
              AND invoice_id = ${invoiceId}::uuid
            ORDER BY line_no ASC
            FOR UPDATE
          `);

          const lockedItems = itemsRes.rows as unknown as LockedInvoiceItemRow[];
          const itemById = new Map<string, LockedInvoiceItemRow>();
          for (const item of lockedItems) {
            itemById.set(item.id, item);
          }

          const qtyToRestoreByItemId = new Map<string, number>();
          if (isPartialReturn && data.returnItems) {
            for (const reqItem of data.returnItems) {
              const found = itemById.get(reqItem.invoiceItemId);
              if (!found) {
                throw new ApiHttpError(
                  400,
                  "INVALID_RETURN_ITEM",
                  `Invoice item ${reqItem.invoiceItemId} does not belong to invoice ${invoiceId}`
                );
              }
              const prevReq = qtyToRestoreByItemId.get(reqItem.invoiceItemId) ?? 0;
              const nextReq = prevReq + reqItem.qtyReturnBase;
              const maxReturnable = Number(found.qty_base) - Number(found.qty_returned_base);
              if (nextReq > maxReturnable) {
                throw new ApiHttpError(
                  409,
                  "RETURN_QTY_EXCEEDS_SOLD",
                  `Cannot return ${nextReq} base units for item ${found.id}; remaining returnable is ${maxReturnable}`
                );
              }
              qtyToRestoreByItemId.set(reqItem.invoiceItemId, nextReq);
            }
          } else {
            for (const item of lockedItems) {
              const remaining = Number(item.qty_base) - Number(item.qty_returned_base);
              if (remaining > 0) {
                qtyToRestoreByItemId.set(item.id, remaining);
              }
            }
          }

          // Load all stock movements for this invoice to compute exact restorable batch/bin buckets
          const movRes = await tx.execute(sql`
            SELECT
              id,
              product_id,
              batch_id,
              loose_bin_id,
              invoice_item_id,
              movement_type,
              qty_delta_base,
              unit_cost_paise_snapshot
            FROM stock_movements
            WHERE shop_id = ${shopId}::uuid
              AND invoice_id = ${invoiceId}::uuid
              AND movement_type IN ('SALE_OUT', 'VOID_RESTORE', 'RETURN_RESTORE')
            ORDER BY created_at DESC, id DESC
          `);

          const movements = movRes.rows as unknown as MovementHistoryRow[];
          const batchIdsToLock = new Set<string>();
          const binIdsToLock = new Set<string>();
          const restoredAlreadyByBucket = new Map<string, number>();

          for (const m of movements) {
            if (m.movement_type === "SALE_OUT") {
              if (m.batch_id) batchIdsToLock.add(m.batch_id);
              if (m.loose_bin_id) binIdsToLock.add(m.loose_bin_id);
            } else if (m.movement_type === "VOID_RESTORE" || m.movement_type === "RETURN_RESTORE") {
              const bucketId = m.batch_id ?? m.loose_bin_id ?? "";
              const key = `${m.invoice_item_id ?? ""}:${bucketId}`;
              restoredAlreadyByBucket.set(
                key,
                (restoredAlreadyByBucket.get(key) ?? 0) + Math.max(0, Number(m.qty_delta_base))
              );
            }
          }

          const lockedBatches = new Map<string, LockedBatchForRestore>();
          const sortedBatchIds = Array.from(batchIdsToLock).sort();
          if (sortedBatchIds.length > 0) {
            const batchLockRes = await tx.execute(sql`
              SELECT id, qty_remaining_base, qty_initial_base, status
              FROM inventory_batches
              WHERE shop_id = ${shopId}::uuid
                AND id IN (${sql.join(sortedBatchIds.map((id) => sql`${id}::uuid`), sql`, `)})
              ORDER BY id ASC
              FOR UPDATE
            `);
            for (const row of batchLockRes.rows as Array<{
              id: string;
              qty_remaining_base: number | string;
              qty_initial_base: number | string;
              status: string;
            }>) {
              lockedBatches.set(row.id, {
                id: row.id,
                qtyRemainingBase: Number(row.qty_remaining_base),
                qtyInitialBase: Number(row.qty_initial_base),
                status: row.status
              });
            }
          }

          const lockedBins = new Map<string, LockedBinForRestore>();
          const sortedBinIds = Array.from(binIdsToLock).sort();
          if (sortedBinIds.length > 0) {
            const binLockRes = await tx.execute(sql`
              SELECT id, qty_remaining_base
              FROM loose_bins
              WHERE shop_id = ${shopId}::uuid
                AND id IN (${sql.join(sortedBinIds.map((id) => sql`${id}::uuid`), sql`, `)})
              ORDER BY id ASC
              FOR UPDATE
            `);
            for (const row of binLockRes.rows as Array<{
              id: string;
              qty_remaining_base: number | string;
            }>) {
              lockedBins.set(row.id, {
                id: row.id,
                qtyRemainingBase: Number(row.qty_remaining_base)
              });
            }
          }

          const restoreMovementType = isPartialReturn ? "RETURN_RESTORE" : "VOID_RESTORE";
          const notePrefix = isPartialReturn ? "Partial return" : "Void";

          for (const [itemId, qtyToRestore] of qtyToRestoreByItemId.entries()) {
            const item = itemById.get(itemId);
            if (!item || qtyToRestore <= 0) continue;

            const nextReturned = Number(item.qty_returned_base) + qtyToRestore;
            await tx
              .update(invoiceItems)
              .set({ qtyReturnedBase: nextReturned })
              .where(and(eq(invoiceItems.shopId, shopId), eq(invoiceItems.id, itemId)));

            if (item.is_adhoc || !item.product_id) {
              continue;
            }

            const itemSaleOuts = movements.filter(
              (m) => m.movement_type === "SALE_OUT" && m.invoice_item_id === itemId
            );

            let remainingToRestore = qtyToRestore;
            for (const saleOut of itemSaleOuts) {
              if (remainingToRestore <= 0) break;
              const soldQty = Math.abs(Number(saleOut.qty_delta_base));
              const bucketId = saleOut.batch_id ?? saleOut.loose_bin_id ?? "";
              const bucketKey = `${itemId}:${bucketId}`;
              const alreadyRestored = restoredAlreadyByBucket.get(bucketKey) ?? 0;
              const restorableFromBucket = Math.max(0, soldQty - alreadyRestored);
              if (restorableFromBucket <= 0) continue;

              const restoreTake = Math.min(remainingToRestore, restorableFromBucket);
              remainingToRestore -= restoreTake;
              restoredAlreadyByBucket.set(bucketKey, alreadyRestored + restoreTake);

              if (saleOut.batch_id) {
                const batch = lockedBatches.get(saleOut.batch_id);
                if (!batch) {
                  throw new Error(`Locked batch ${saleOut.batch_id} missing during restore`);
                }
                const nextQty = Math.min(batch.qtyInitialBase, batch.qtyRemainingBase + restoreTake);
                const nextStatus =
                  batch.status === "DEPLETED" && nextQty > 0 ? "ACTIVE" : batch.status;
                batch.qtyRemainingBase = nextQty;
                batch.status = nextStatus;

                await tx
                  .update(inventoryBatches)
                  .set({
                    qtyRemainingBase: nextQty,
                    status: nextStatus
                  })
                  .where(
                    and(eq(inventoryBatches.shopId, shopId), eq(inventoryBatches.id, batch.id))
                  );

                await tx.insert(stockMovements).values({
                  shopId,
                  productId: item.product_id,
                  batchId: batch.id,
                  looseBinId: null,
                  invoiceId,
                  invoiceItemId: itemId,
                  movementType: restoreMovementType,
                  qtyDeltaBase: restoreTake,
                  unitCostPaiseSnapshot: Number(saleOut.unit_cost_paise_snapshot),
                  note: `${notePrefix} ${invRow.bill_number}: ${data.reason.trim()}`
                });
              } else if (saleOut.loose_bin_id) {
                const bin = lockedBins.get(saleOut.loose_bin_id);
                if (!bin) {
                  throw new Error(`Locked loose bin ${saleOut.loose_bin_id} missing during restore`);
                }
                bin.qtyRemainingBase += restoreTake;

                await tx
                  .update(looseBins)
                  .set({ qtyRemainingBase: bin.qtyRemainingBase })
                  .where(and(eq(looseBins.shopId, shopId), eq(looseBins.id, bin.id)));

                await tx.insert(stockMovements).values({
                  shopId,
                  productId: item.product_id,
                  batchId: null,
                  looseBinId: bin.id,
                  invoiceId,
                  invoiceItemId: itemId,
                  movementType: restoreMovementType,
                  qtyDeltaBase: restoreTake,
                  unitCostPaiseSnapshot: Number(saleOut.unit_cost_paise_snapshot),
                  note: `${notePrefix} ${invRow.bill_number}: ${data.reason.trim()}`
                });
              }
            }
          }

          const priorCreditsRes = await tx.execute(sql`
            SELECT COALESCE(SUM(amount_paise), 0)::bigint AS prior_return_credit
            FROM ledger_entries
            WHERE shop_id = ${shopId}::uuid
              AND invoice_id = ${invoiceId}::uuid
              AND entry_type = 'RETURN_CREDIT'
          `);
          const priorReturnCreditPaise = Number(
            (priorCreditsRes.rows[0] as { prior_return_credit?: number | string } | undefined)
              ?.prior_return_credit ?? 0
          );

          const invoiceTotalPaise = Number(invRow.total_paise);
          const netOriginalCashPaise = Math.max(
            0,
            Number(invRow.cash_paid_paise) - Number(invRow.change_returned_paise)
          );
          const originalUpiPaise = Number(invRow.upi_paid_paise);
          const priorVoidCashPaise = Number(invRow.void_refund_cash_paise);
          const priorVoidUpiPaise = Number(invRow.void_refund_upi_paise);

          let refundCashPaise = 0;
          let refundUpiPaise = 0;
          let creditReversedPaise = 0;
          let nextStatus: "VOIDED" | "PARTIALLY_RETURNED";

          if (!isPartialReturn) {
            nextStatus = "VOIDED";

            const unreversedRes = await tx.execute(sql`
              SELECT l.id, l.amount_paise
              FROM ledger_entries l
              WHERE l.shop_id = ${shopId}::uuid
                AND l.invoice_id = ${invoiceId}::uuid
                AND l.entry_type = 'SALE_DEBIT'
                AND NOT EXISTS (
                  SELECT 1
                  FROM ledger_entries rv
                  WHERE rv.shop_id = l.shop_id
                    AND rv.reversed_entry_id = l.id
                )
              LIMIT 1
            `);
            const saleDebitRow = unreversedRes.rows[0] as
              | { id: string; amount_paise: number | string }
              | undefined;

            if (saleDebitRow && invRow.customer_id) {
              const reversalAmt = Math.max(
                0,
                Number(saleDebitRow.amount_paise) - priorReturnCreditPaise
              );
              if (reversalAmt > 0) {
                await tx.insert(ledgerEntries).values({
                  shopId,
                  partyType: "CUSTOMER",
                  customerId: invRow.customer_id,
                  invoiceId,
                  reversedEntryId: saleDebitRow.id,
                  txIdempotencyKey: data.idempotencyKey,
                  entrySeq: 1,
                  entryType: "VOID_REVERSAL",
                  direction: "CREDIT",
                  paymentMode: "ADJUSTMENT",
                  amountPaise: reversalAmt,
                  entryDate: businessDate,
                  note: `Void ${invRow.bill_number}: ${data.reason.trim()}`
                });
                creditReversedPaise = reversalAmt;
              }
            }

            const remainingCap = Math.max(
              0,
              invoiceTotalPaise -
                priorReturnCreditPaise -
                priorVoidCashPaise -
                priorVoidUpiPaise -
                creditReversedPaise
            );

            const maxCashRemaining = Math.max(0, netOriginalCashPaise - priorVoidCashPaise);
            const maxUpiRemaining = Math.max(0, originalUpiPaise - priorVoidUpiPaise);

            refundCashPaise = Math.min(maxCashRemaining, remainingCap);
            refundUpiPaise = Math.min(maxUpiRemaining, Math.max(0, remainingCap - refundCashPaise));

            await tx
              .update(invoices)
              .set({
                status: "VOIDED",
                voidedAt: new Date(),
                voidBusinessDate: businessDate,
                voidReason: data.reason.trim(),
                voidIdempotencyKey: data.idempotencyKey,
                voidRefundCashPaise: priorVoidCashPaise + refundCashPaise,
                voidRefundUpiPaise: priorVoidUpiPaise + refundUpiPaise
              })
              .where(and(eq(invoices.shopId, shopId), eq(invoices.id, invoiceId)));
          } else {
            nextStatus = "PARTIALLY_RETURNED";

            let rawReturnPaise = 0;
            for (const [itemId, qtyToReturn] of qtyToRestoreByItemId.entries()) {
              const item = itemById.get(itemId);
              if (!item || qtyToReturn <= 0) continue;
              const lineQty = Number(item.qty_base);
              const lineTotal = Number(item.line_total_paise);
              if (qtyToReturn === lineQty && Number(item.qty_returned_base) === 0) {
                rawReturnPaise += lineTotal;
              } else {
                rawReturnPaise += Math.round((qtyToReturn * lineTotal) / lineQty);
              }
            }

            const remainingReturnablePaise = Math.max(
              0,
              invoiceTotalPaise - priorReturnCreditPaise - priorVoidCashPaise - priorVoidUpiPaise
            );
            const effectiveReturnPaise = Math.min(rawReturnPaise, remainingReturnablePaise);

            if (effectiveReturnPaise > 0) {
              if (invRow.customer_id) {
                await tx.insert(ledgerEntries).values({
                  shopId,
                  partyType: "CUSTOMER",
                  customerId: invRow.customer_id,
                  invoiceId,
                  reversedEntryId: null,
                  txIdempotencyKey: data.idempotencyKey,
                  entrySeq: 1,
                  entryType: "RETURN_CREDIT",
                  direction: "CREDIT",
                  paymentMode: "ADJUSTMENT",
                  amountPaise: effectiveReturnPaise,
                  entryDate: businessDate,
                  note: `Return ${invRow.bill_number}: ${data.reason.trim()}`
                });
                creditReversedPaise = effectiveReturnPaise;
              } else {
                const maxCashRemaining = Math.max(0, netOriginalCashPaise - priorVoidCashPaise);
                const maxUpiRemaining = Math.max(0, originalUpiPaise - priorVoidUpiPaise);
                refundCashPaise = Math.min(maxCashRemaining, effectiveReturnPaise);
                refundUpiPaise = Math.min(
                  maxUpiRemaining,
                  Math.max(0, effectiveReturnPaise - refundCashPaise)
                );
              }
            }

            await tx
              .update(invoices)
              .set({
                status: "PARTIALLY_RETURNED",
                voidReason: data.reason.trim(),
                voidRefundCashPaise: priorVoidCashPaise + refundCashPaise,
                voidRefundUpiPaise: priorVoidUpiPaise + refundUpiPaise
              })
              .where(and(eq(invoices.shopId, shopId), eq(invoices.id, invoiceId)));
          }

          const responseBody: VoidInvoiceResponse = VoidInvoiceResponseSchema.parse({
            idempotentReplay: false,
            invoiceId,
            status: nextStatus,
            refundCashPaise,
            refundUpiPaise,
            creditReversedPaise
          });

          await completeIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            targetTable: "invoices",
            targetId: invoiceId,
            responseStatus: 200,
            responseBody: {
              ...(responseBody as unknown as Record<string, unknown>),
              businessDate
            }
          });

          return { statusCode: 200, body: responseBody };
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
}
