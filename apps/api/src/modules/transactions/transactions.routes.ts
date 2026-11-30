import {
  customers,
  inventoryBatches,
  invoiceItems,
  invoices,
  ledgerEntries,
  looseBins,
  products,
  shops,
  stockMovements,
  withShopTx,
  type DbHandle,
  type ProductRow
} from "@voicekhata/db";
import {
  CommitTransactionRequestSchema,
  CommitTransactionResponseSchema,
  splitMrpInclusiveTax,
  transliterateIndicToLatin,
  type CommitTransactionResponse,
  type DraftLineItem
} from "@voicekhata/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  acquireIdempotencyRecord,
  ApiHttpError,
  assertRegisterOpen,
  completeIdempotencyRecord,
  computeCustomerRiskSummaries,
  computeShopBusinessDate,
  defaultEndOfMonthDate,
  hashRequestPayload,
  sendApiError
} from "../../lib/shop-math.js";

export interface TransactionsRoutesDeps {
  dbHandle: DbHandle | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LockedBatchRow {
  id: string;
  qtyRemainingBase: number;
  costPricePaise: number;
}

interface LockedLooseBinRow {
  id: string;
  qtyRemainingBase: number;
}

interface ResolvedSaleLine {
  lineNo: number;
  draftItem: DraftLineItem;
  product: ProductRow | null;
  isAdhoc: boolean;
  priceUnitBaseQty: number;
  gstRateBps: number;
  isMrpInclusive: boolean;
  taxablePaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  lineTotalPaise: number;
}

export async function registerTransactionsRoutes(
  app: FastifyInstance,
  deps: TransactionsRoutesDeps
): Promise<void> {
  app.post(
    "/api/v1/transactions/commit",
    {
      schema: {
        tags: ["Transactions"],
        summary: "Atomically commit a confirmed SALE (or non-empty CORRECTION) or PAYMENT transaction"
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

      const parsed = CommitTransactionRequestSchema.safeParse(rawBody);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid transaction commit request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const payload = parsed.data;
      const { draft } = payload;

      if (
        draft.intent === "EXPENSE" ||
        draft.intent === "PURCHASE" ||
        draft.intent === "QUERY" ||
        (draft.intent === "CORRECTION" && draft.underlyingIntent === "PURCHASE")
      ) {
        return reply.status(400).send({
          error: `Intent ${draft.intent} cannot be committed to /api/v1/transactions/commit`,
          code: "INVALID_INTENT"
        });
      }

      const effectiveIntent: "SALE" | "PAYMENT" =
        draft.intent === "PAYMENT" ||
        (draft.intent === "CORRECTION" && draft.underlyingIntent === "PAYMENT")
          ? "PAYMENT"
          : "SALE";

      if (effectiveIntent === "SALE" && draft.items.length === 0) {
        return reply.status(400).send({
          error: "Sale transaction requires at least one line item",
          code: "EMPTY_ITEMS"
        });
      }

      if (draft.ambiguousFields.length > 0) {
        return reply.status(422).send({
          error: "Resolve ambiguous draft fields before committing",
          code: "AMBIGUOUS_DRAFT",
          ambiguousFields: draft.ambiguousFields
        });
      }

      const hasCustomerHint = Boolean(
        payload.customerId || draft.customerId?.trim() || draft.customerName?.trim()
      );
      if (effectiveIntent === "SALE" && draft.paymentSplit.udhaarPaise > 0 && !hasCustomerHint) {
        return reply.status(422).send({
          error: "Customer selection is required when udhaarPaise > 0",
          code: "CUSTOMER_REQUIRED"
        });
      }
      if (effectiveIntent === "PAYMENT" && !hasCustomerHint) {
        return reply.status(422).send({
          error: "Customer selection is required for khata payment",
          code: "CUSTOMER_REQUIRED"
        });
      }

      const requestHash = hashRequestPayload({
        intent: effectiveIntent,
        draft: payload.draft,
        customerId: payload.customerId ?? null,
        dueDate: payload.dueDate ?? null,
        source: payload.source
      });

      const shopId = auth.shopId;

      try {
        const result = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const idem = await acquireIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: payload.idempotencyKey,
            intent: effectiveIntent,
            requestHash,
            ...(payload.clientCreatedAt
              ? { clientCreatedAt: new Date(payload.clientCreatedAt) }
              : {})
          });

          if (idem.kind === "CONFLICT_HASH_MISMATCH") {
            throw new ApiHttpError(
              422,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key already used with a different transaction payload"
            );
          }
          if (idem.kind === "IN_PROGRESS") {
            throw new ApiHttpError(
              409,
              "IDEMPOTENCY_IN_PROGRESS",
              "Transaction with this idempotency key is already in progress"
            );
          }
          if (idem.kind === "REPLAY") {
            const replayed = CommitTransactionResponseSchema.parse({
              ...idem.responseBody,
              idempotentReplay: true
            });
            return { statusCode: idem.responseStatus, body: replayed };
          }

          const [shopRow] = await tx
            .select({ id: shops.id, gstMode: shops.gstMode })
            .from(shops)
            .where(eq(shops.id, shopId))
            .limit(1);

          if (!shopRow) {
            throw new ApiHttpError(404, "SHOP_NOT_FOUND", "Authenticated shop not found");
          }

          const businessDate = await computeShopBusinessDate(tx, shopId);
          await assertRegisterOpen(tx, shopId, businessDate);

          // Resolve customer (UUID -> customerCode -> unique normalized displayName)
          let resolvedCustomer: {
            id: string;
            displayName: string;
            creditLimitPaise: number;
          } | null = null;

          if (payload.customerId) {
            const [byExplicitUuid] = await tx
              .select({
                id: customers.id,
                displayName: customers.displayName,
                creditLimitPaise: customers.creditLimitPaise
              })
              .from(customers)
              .where(
                and(
                  eq(customers.shopId, shopId),
                  eq(customers.id, payload.customerId),
                  eq(customers.isActive, true)
                )
              )
              .limit(1);

            if (!byExplicitUuid) {
              throw new ApiHttpError(
                404,
                "CUSTOMER_NOT_FOUND",
                `Customer ${payload.customerId} not found in this shop`
              );
            }
            resolvedCustomer = {
              id: byExplicitUuid.id,
              displayName: byExplicitUuid.displayName,
              creditLimitPaise: Number(byExplicitUuid.creditLimitPaise)
            };
          } else if (draft.customerId?.trim()) {
            const rawCustRef = draft.customerId.trim();
            if (UUID_REGEX.test(rawCustRef)) {
              const [byUuid] = await tx
                .select({
                  id: customers.id,
                  displayName: customers.displayName,
                  creditLimitPaise: customers.creditLimitPaise
                })
                .from(customers)
                .where(
                  and(
                    eq(customers.shopId, shopId),
                    eq(customers.id, rawCustRef),
                    eq(customers.isActive, true)
                  )
                )
                .limit(1);
              if (byUuid) {
                resolvedCustomer = {
                  id: byUuid.id,
                  displayName: byUuid.displayName,
                  creditLimitPaise: Number(byUuid.creditLimitPaise)
                };
              }
            } else {
              const [byCode] = await tx
                .select({
                  id: customers.id,
                  displayName: customers.displayName,
                  creditLimitPaise: customers.creditLimitPaise
                })
                .from(customers)
                .where(
                  and(
                    eq(customers.shopId, shopId),
                    eq(customers.customerCode, rawCustRef),
                    eq(customers.isActive, true)
                  )
                )
                .limit(1);
              if (byCode) {
                resolvedCustomer = {
                  id: byCode.id,
                  displayName: byCode.displayName,
                  creditLimitPaise: Number(byCode.creditLimitPaise)
                };
              }
            }
          }

          if (!resolvedCustomer && draft.customerName?.trim()) {
            const normName = transliterateIndicToLatin(draft.customerName);
            if (normName) {
              const matches = await tx
                .select({
                  id: customers.id,
                  displayName: customers.displayName,
                  creditLimitPaise: customers.creditLimitPaise
                })
                .from(customers)
                .where(
                  and(
                    eq(customers.shopId, shopId),
                    eq(customers.displayNameNormalized, normName),
                    eq(customers.isActive, true)
                  )
                )
                .limit(2);

              if (matches.length > 1) {
                throw new ApiHttpError(
                  422,
                  "AMBIGUOUS_CUSTOMER",
                  `Multiple customers match "${draft.customerName}"; select exact customerId`
                );
              }
              const single = matches[0];
              if (single) {
                resolvedCustomer = {
                  id: single.id,
                  displayName: single.displayName,
                  creditLimitPaise: Number(single.creditLimitPaise)
                };
              }
            }
          }

          // Branch 1: PAYMENT (Customer Khata Settlement)
          if (effectiveIntent === "PAYMENT") {
            if (!resolvedCustomer) {
              throw new ApiHttpError(
                422,
                "CUSTOMER_REQUIRED",
                "Resolved customer is required for khata payment"
              );
            }

            const cashPaise = draft.paymentSplit.cashPaise;
            const upiPaise = draft.paymentSplit.upiPaise;
            const udhaarPaise = draft.paymentSplit.udhaarPaise;

            if (udhaarPaise > 0) {
              throw new ApiHttpError(
                400,
                "INVALID_PAYMENT_SPLIT",
                "udhaarPaise must be 0 when recording a khata payment"
              );
            }
            if (cashPaise + upiPaise <= 0) {
              throw new ApiHttpError(
                400,
                "INVALID_PAYMENT_AMOUNT",
                "cashPaise + upiPaise must be greater than zero"
              );
            }

            let entrySeq = 1;
            let firstEntryId: string | undefined;

            if (cashPaise > 0) {
              const [insertedCash] = await tx
                .insert(ledgerEntries)
                .values({
                  shopId,
                  partyType: "CUSTOMER",
                  customerId: resolvedCustomer.id,
                  invoiceId: null,
                  txIdempotencyKey: payload.idempotencyKey,
                  entrySeq,
                  entryType: "CASH_IN",
                  direction: "CREDIT",
                  paymentMode: "CASH",
                  amountPaise: cashPaise,
                  entryDate: businessDate,
                  note: "Khata cash payment",
                  rawTranscript: draft.rawTranscript
                })
                .returning({ id: ledgerEntries.id });

              firstEntryId = insertedCash?.id;
              entrySeq += 1;
            }

            if (upiPaise > 0) {
              const [insertedUpi] = await tx
                .insert(ledgerEntries)
                .values({
                  shopId,
                  partyType: "CUSTOMER",
                  customerId: resolvedCustomer.id,
                  invoiceId: null,
                  txIdempotencyKey: payload.idempotencyKey,
                  entrySeq,
                  entryType: "UPI_IN",
                  direction: "CREDIT",
                  paymentMode: "UPI",
                  amountPaise: upiPaise,
                  entryDate: businessDate,
                  note: "Khata UPI payment",
                  rawTranscript: draft.rawTranscript
                })
                .returning({ id: ledgerEntries.id });

              if (!firstEntryId) {
                firstEntryId = insertedUpi?.id;
              }
            }

            if (!firstEntryId) {
              throw new Error("Failed to insert khata payment ledger entry");
            }

            const customerSummaries = await computeCustomerRiskSummaries(tx, shopId, businessDate, [
              resolvedCustomer.id
            ]);
            const updatedCustomer = customerSummaries.get(resolvedCustomer.id);
            const balanceAfterPaise = updatedCustomer?.balancePaise ?? 0;

            const responseBody: CommitTransactionResponse = CommitTransactionResponseSchema.parse({
              idempotentReplay: false,
              intent: "PAYMENT",
              totalPaise: cashPaise + upiPaise,
              changeReturnedPaise: 0,
              customerId: resolvedCustomer.id,
              balanceAfterPaise,
              warnings: []
            });

            await completeIdempotencyRecord(tx, {
              shopId,
              idempotencyKey: payload.idempotencyKey,
              targetTable: "ledger_entries",
              targetId: firstEntryId,
              responseStatus: 200,
              responseBody: responseBody as unknown as Record<string, unknown>
            });

            return { statusCode: 200, body: responseBody };
          }

          // Branch 2: SALE (or non-empty CORRECTION normalized to SALE)
          const resolvedLines: ResolvedSaleLine[] = [];
          const requiredQtyByProductId = new Map<string, { product: ProductRow; totalQtyBase: number }>();

          for (let i = 0; i < draft.items.length; i += 1) {
            const item = draft.items[i];
            if (!item) continue;

            let matchedProduct: ProductRow | null = null;
            let isAdhoc = false;

            if (UUID_REGEX.test(item.skuId)) {
              const [found] = await tx
                .select()
                .from(products)
                .where(
                  and(
                    eq(products.shopId, shopId),
                    eq(products.id, item.skuId),
                    eq(products.isActive, true)
                  )
                )
                .limit(1);
              if (!found) {
                throw new ApiHttpError(
                  404,
                  "PRODUCT_NOT_FOUND",
                  `Product ${item.skuId} not found in this shop`
                );
              }
              matchedProduct = found;
            } else if (item.skuId.startsWith("ADHOC_")) {
              isAdhoc = true;
            } else {
              const [foundByCode] = await tx
                .select()
                .from(products)
                .where(
                  and(
                    eq(products.shopId, shopId),
                    eq(products.skuCode, item.skuId),
                    eq(products.isActive, true)
                  )
                )
                .limit(1);
              if (!foundByCode) {
                throw new ApiHttpError(
                  422,
                  "PRODUCT_NOT_FOUND",
                  `SKU "${item.skuId}" (${item.canonicalName}) does not exist in this shop catalog`
                );
              }
              matchedProduct = foundByCode;
            }

            let priceUnitBaseQty: number;
            if (matchedProduct) {
              priceUnitBaseQty = Math.max(1, Number(matchedProduct.sellUnitBaseQty));
            } else if (item.baseMultiplier !== undefined) {
              priceUnitBaseQty = Math.max(1, item.baseMultiplier);
            } else if (
              item.unitLabel === "kg" ||
              item.unitLabel === "litre" ||
              (item.quantityBase >= 1000 &&
                item.lineTotalPaise === Math.round((item.quantityBase * item.unitPricePaise) / 1000))
            ) {
              priceUnitBaseQty = 1000;
            } else {
              priceUnitBaseQty = 1;
            }

            const rawLinePaise = Math.round(
              (item.quantityBase * item.unitPricePaise) / priceUnitBaseQty
            );
            const gstRateBps =
              shopRow.gstMode === "unregistered"
                ? 0
                : matchedProduct
                  ? Number(matchedProduct.gstRateBps)
                  : Math.round((item.gstPercent ?? 0) * 100);
            const isMrpInclusive = matchedProduct ? matchedProduct.isMrpInclusive : true;

            let taxablePaise: number;
            let taxPaise: number;
            let lineTotalPaise: number;

            if (gstRateBps <= 0) {
              taxablePaise = rawLinePaise;
              taxPaise = 0;
              lineTotalPaise = rawLinePaise;
            } else if (isMrpInclusive) {
              const taxSplit = splitMrpInclusiveTax(rawLinePaise, gstRateBps / 100);
              taxablePaise = taxSplit.basePaise;
              taxPaise = taxSplit.taxPaise;
              lineTotalPaise = rawLinePaise;
            } else {
              taxablePaise = rawLinePaise;
              taxPaise = Math.round((rawLinePaise * gstRateBps) / 10000);
              lineTotalPaise = taxablePaise + taxPaise;
            }

            const cgstPaise = Math.floor(taxPaise / 2);
            const sgstPaise = taxPaise - cgstPaise;

            resolvedLines.push({
              lineNo: i + 1,
              draftItem: item,
              product: matchedProduct,
              isAdhoc,
              priceUnitBaseQty,
              gstRateBps,
              isMrpInclusive,
              taxablePaise,
              taxPaise,
              cgstPaise,
              sgstPaise,
              lineTotalPaise
            });

            if (matchedProduct) {
              const existingReq = requiredQtyByProductId.get(matchedProduct.id);
              if (existingReq) {
                existingReq.totalQtyBase += item.quantityBase;
              } else {
                requiredQtyByProductId.set(matchedProduct.id, {
                  product: matchedProduct,
                  totalQtyBase: item.quantityBase
                });
              }
            }
          }

          const subtotalPaise = resolvedLines.reduce((sum, l) => sum + l.lineTotalPaise, 0);
          const taxablePaise = resolvedLines.reduce((sum, l) => sum + l.taxablePaise, 0);
          const taxPaise = resolvedLines.reduce((sum, l) => sum + l.taxPaise, 0);
          const cgstPaise = resolvedLines.reduce((sum, l) => sum + l.cgstPaise, 0);
          const sgstPaise = resolvedLines.reduce((sum, l) => sum + l.sgstPaise, 0);
          const totalPaise = subtotalPaise;

          const cashPaidPaise = draft.paymentSplit.cashPaise;
          const upiPaidPaise = draft.paymentSplit.upiPaise;
          const udhaarPaise = draft.paymentSplit.udhaarPaise;
          let changeReturnedPaise = 0;

          if (udhaarPaise > 0) {
            if (!resolvedCustomer) {
              throw new ApiHttpError(
                422,
                "CUSTOMER_REQUIRED",
                "Resolved customer is required when udhaarPaise > 0"
              );
            }
            if (cashPaidPaise + upiPaidPaise + udhaarPaise !== totalPaise) {
              throw new ApiHttpError(
                400,
                "PAYMENT_MISMATCH",
                `Payment split (${cashPaidPaise + upiPaidPaise + udhaarPaise}) must equal bill total (${totalPaise}) when udhaar > 0`
              );
            }
          } else {
            const tenderedPaise = cashPaidPaise + upiPaidPaise;
            if (tenderedPaise < totalPaise) {
              throw new ApiHttpError(
                400,
                "INSUFFICIENT_PAYMENT",
                `Tendered amount (${tenderedPaise}) is less than bill total (${totalPaise})`
              );
            }
            changeReturnedPaise = tenderedPaise - totalPaise;
            if (changeReturnedPaise > cashPaidPaise) {
              throw new ApiHttpError(
                400,
                "UPI_OVER_TENDER",
                "UPI payment cannot exceed bill total and produce cash change"
              );
            }
          }

          // Acyclic FEFO lock order: sort productIds ascending before SELECT ... FOR UPDATE
          const sortedProductIds = Array.from(requiredQtyByProductId.keys()).sort();
          const lockedBatchesByProduct = new Map<string, LockedBatchRow[]>();
          const lockedLooseBinByProduct = new Map<string, LockedLooseBinRow>();

          for (const productId of sortedProductIds) {
            const entry = requiredQtyByProductId.get(productId);
            if (!entry) continue;

            if (entry.product.skuType === "packed") {
              const batchRes = await tx.execute(sql`
                SELECT id, qty_remaining_base, cost_price_paise
                FROM inventory_batches
                WHERE shop_id = ${shopId}::uuid
                  AND product_id = ${productId}::uuid
                  AND status = 'ACTIVE'
                  AND qty_remaining_base > 0
                ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC
                FOR UPDATE
              `);

              const batches: LockedBatchRow[] = (
                batchRes.rows as Array<{
                  id: string;
                  qty_remaining_base: number | string;
                  cost_price_paise: number | string;
                }>
              ).map((b) => ({
                id: b.id,
                qtyRemainingBase: Number(b.qty_remaining_base),
                costPricePaise: Number(b.cost_price_paise)
              }));

              const totalAvailable = batches.reduce((sum, b) => sum + b.qtyRemainingBase, 0);
              if (totalAvailable < entry.totalQtyBase) {
                throw new ApiHttpError(
                  409,
                  "INSUFFICIENT_STOCK",
                  `Insufficient stock for ${entry.product.canonicalName}: available ${totalAvailable}, requested ${entry.totalQtyBase}`,
                  {
                    productId,
                    canonicalName: entry.product.canonicalName,
                    availableQtyBase: totalAvailable,
                    requestedQtyBase: entry.totalQtyBase
                  }
                );
              }

              lockedBatchesByProduct.set(productId, batches);
            } else {
              const binRes = await tx.execute(sql`
                SELECT id, qty_remaining_base
                FROM loose_bins
                WHERE shop_id = ${shopId}::uuid
                  AND product_id = ${productId}::uuid
                FOR UPDATE
              `);

              const binRow = binRes.rows[0] as
                | { id: string; qty_remaining_base: number | string }
                | undefined;
              const available = binRow ? Number(binRow.qty_remaining_base) : 0;

              if (!binRow || available < entry.totalQtyBase) {
                throw new ApiHttpError(
                  409,
                  "INSUFFICIENT_STOCK",
                  `Insufficient loose bin stock for ${entry.product.canonicalName}: available ${available}, requested ${entry.totalQtyBase}`,
                  {
                    productId,
                    canonicalName: entry.product.canonicalName,
                    availableQtyBase: available,
                    requestedQtyBase: entry.totalQtyBase
                  }
                );
              }

              lockedLooseBinByProduct.set(productId, {
                id: binRow.id,
                qtyRemainingBase: available
              });
            }
          }

          // Lock & increment daily_bill_sequences AFTER inventory locks
          const seqRes = await tx.execute(sql`
            INSERT INTO daily_bill_sequences (shop_id, bill_date, last_seq)
            VALUES (${shopId}::uuid, ${businessDate}::date, 1)
            ON CONFLICT (shop_id, bill_date)
            DO UPDATE SET last_seq = daily_bill_sequences.last_seq + 1
            RETURNING last_seq
          `);
          const seqRow = seqRes.rows[0] as { last_seq?: number | string } | undefined;
          const seq = Number(seqRow?.last_seq ?? 1);
          const dateTag = `${businessDate.slice(2, 4)}${businessDate.slice(5, 7)}${businessDate.slice(8, 10)}`;
          const billNumber = `VK-${dateTag}-${String(seq).padStart(4, "0")}`;

          let previousBalanceSnapshotPaise = 0;
          if (resolvedCustomer) {
            const prevSummary = await computeCustomerRiskSummaries(tx, shopId, businessDate, [
              resolvedCustomer.id
            ]);
            previousBalanceSnapshotPaise = prevSummary.get(resolvedCustomer.id)?.balancePaise ?? 0;
          }

          const invoiceDueDate =
            udhaarPaise > 0
              ? (payload.dueDate ?? defaultEndOfMonthDate(businessDate))
              : (payload.dueDate ?? null);

          const [createdInvoice] = await tx
            .insert(invoices)
            .values({
              shopId,
              customerId: resolvedCustomer ? resolvedCustomer.id : null,
              billNumber,
              idempotencyKey: payload.idempotencyKey,
              status: "COMMITTED",
              gstModeSnapshot: shopRow.gstMode,
              subtotalPaise,
              discountPaise: 0,
              taxablePaise,
              taxPaise,
              cgstPaise,
              sgstPaise,
              totalPaise,
              cashPaidPaise,
              upiPaidPaise,
              udhaarPaise,
              changeReturnedPaise,
              previousBalanceSnapshotPaise,
              dueDate: invoiceDueDate,
              businessDate,
              source: payload.source,
              rawTranscript: draft.rawTranscript,
              ...(payload.clientCreatedAt
                ? { clientCreatedAt: new Date(payload.clientCreatedAt) }
                : {})
            })
            .returning({ id: invoices.id });

          if (!createdInvoice) {
            throw new Error("Failed to insert invoice");
          }

          for (const line of resolvedLines) {
            const [createdItem] = await tx
              .insert(invoiceItems)
              .values({
                shopId,
                invoiceId: createdInvoice.id,
                lineNo: line.lineNo,
                productId: line.product ? line.product.id : null,
                isAdhoc: line.isAdhoc,
                skuCodeSnapshot: line.product?.skuCode ?? line.draftItem.skuId,
                productNameSnapshot: line.product?.canonicalName ?? line.draftItem.canonicalName,
                skuTypeSnapshot: line.product?.skuType ?? "packed",
                unitLabelSnapshot: line.product?.sellUnitName ?? line.draftItem.unitLabel,
                priceUnitBaseQty: line.priceUnitBaseQty,
                qtyBase: line.draftItem.quantityBase,
                unitPricePaise: line.draftItem.unitPricePaise,
                costPricePaiseSnapshot: line.product ? Math.max(0, Number(line.product.costPricePaise)) : 0,
                discountPaise: 0,
                gstRateBps: line.gstRateBps,
                isMrpInclusive: line.isMrpInclusive,
                taxablePaise: line.taxablePaise,
                taxPaise: line.taxPaise,
                cgstPaise: line.cgstPaise,
                sgstPaise: line.sgstPaise,
                lineTotalPaise: line.lineTotalPaise
              })
              .returning({ id: invoiceItems.id });

            if (!createdItem) {
              throw new Error(`Failed to insert invoice item line ${line.lineNo}`);
            }

            if (!line.product) {
              continue;
            }

            if (line.product.skuType === "packed") {
              const batches = lockedBatchesByProduct.get(line.product.id) ?? [];
              let remainingToDeduct = line.draftItem.quantityBase;

              for (const batch of batches) {
                if (remainingToDeduct <= 0) break;
                if (batch.qtyRemainingBase <= 0) continue;

                const take = Math.min(batch.qtyRemainingBase, remainingToDeduct);
                batch.qtyRemainingBase -= take;
                remainingToDeduct -= take;

                await tx
                  .update(inventoryBatches)
                  .set({
                    qtyRemainingBase: batch.qtyRemainingBase,
                    status: batch.qtyRemainingBase === 0 ? "DEPLETED" : "ACTIVE"
                  })
                  .where(
                    and(
                      eq(inventoryBatches.shopId, shopId),
                      eq(inventoryBatches.id, batch.id)
                    )
                  );

                await tx.insert(stockMovements).values({
                  shopId,
                  productId: line.product.id,
                  batchId: batch.id,
                  looseBinId: null,
                  invoiceId: createdInvoice.id,
                  invoiceItemId: createdItem.id,
                  movementType: "SALE_OUT",
                  qtyDeltaBase: -take,
                  unitCostPaiseSnapshot: batch.costPricePaise,
                  note: `Bill ${billNumber}`
                });
              }
            } else {
              const bin = lockedLooseBinByProduct.get(line.product.id);
              if (!bin) {
                throw new Error(`Locked loose bin missing for product ${line.product.id}`);
              }
              const take = line.draftItem.quantityBase;
              bin.qtyRemainingBase -= take;

              await tx
                .update(looseBins)
                .set({
                  qtyRemainingBase: bin.qtyRemainingBase
                })
                .where(and(eq(looseBins.shopId, shopId), eq(looseBins.id, bin.id)));

              await tx.insert(stockMovements).values({
                shopId,
                productId: line.product.id,
                batchId: null,
                looseBinId: bin.id,
                invoiceId: createdInvoice.id,
                invoiceItemId: createdItem.id,
                movementType: "SALE_OUT",
                qtyDeltaBase: -take,
                unitCostPaiseSnapshot: Number(line.product.costPricePaise),
                note: `Bill ${billNumber}`
              });
            }
          }

          if (udhaarPaise > 0 && resolvedCustomer) {
            await tx.insert(ledgerEntries).values({
              shopId,
              partyType: "CUSTOMER",
              customerId: resolvedCustomer.id,
              invoiceId: createdInvoice.id,
              txIdempotencyKey: payload.idempotencyKey,
              entrySeq: 1,
              entryType: "SALE_DEBIT",
              direction: "DEBIT",
              paymentMode: "CREDIT",
              amountPaise: udhaarPaise,
              dueDate: invoiceDueDate,
              entryDate: businessDate,
              note: `Bill ${billNumber}`,
              rawTranscript: draft.rawTranscript
            });
          }

          const warnings: string[] = [];
          let balanceAfterPaise: number | undefined;

          if (resolvedCustomer) {
            const afterSummary = await computeCustomerRiskSummaries(tx, shopId, businessDate, [
              resolvedCustomer.id
            ]);
            const custAfter = afterSummary.get(resolvedCustomer.id);
            balanceAfterPaise = custAfter?.balancePaise ?? previousBalanceSnapshotPaise + udhaarPaise;

            if (
              resolvedCustomer.creditLimitPaise > 0 &&
              balanceAfterPaise > resolvedCustomer.creditLimitPaise
            ) {
              warnings.push(
                `${resolvedCustomer.displayName} exceeded credit limit (₹${(balanceAfterPaise / 100).toFixed(2)} / ₹${(resolvedCustomer.creditLimitPaise / 100).toFixed(2)})`
              );
            }
          }

          const responseBody: CommitTransactionResponse = CommitTransactionResponseSchema.parse({
            idempotentReplay: false,
            intent: "SALE",
            invoiceId: createdInvoice.id,
            billNumber,
            totalPaise,
            changeReturnedPaise,
            ...(resolvedCustomer ? { customerId: resolvedCustomer.id } : {}),
            ...(balanceAfterPaise !== undefined ? { balanceAfterPaise } : {}),
            warnings
          });

          await completeIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: payload.idempotencyKey,
            targetTable: "invoices",
            targetId: createdInvoice.id,
            responseStatus: 200,
            responseBody: responseBody as unknown as Record<string, unknown>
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
