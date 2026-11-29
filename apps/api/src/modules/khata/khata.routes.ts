import {
  customerAliases,
  customers,
  invoiceItems,
  invoices,
  ledgerEntries,
  withShopTx,
  type DbHandle
} from "@voicekhata/db";
import {
  CreateCustomerRequestSchema,
  KhataCustomerDetailSchema,
  KhataListResponseSchema,
  transliterateIndicToLatin,
  type RiskTier
} from "@voicekhata/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { normalizePhone, requireShopAuth } from "../../lib/auth.js";
import {
  ApiHttpError,
  computeCustomerRiskSummaries,
  computeShopBusinessDate,
  extractPgErrorCode,
  sendApiError
} from "../../lib/shop-math.js";

export interface KhataRoutesDeps {
  dbHandle: DbHandle | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RISK_PRIORITY: Record<RiskTier, number> = {
  RED: 0,
  AMBER: 1,
  GREEN: 2
};

export async function registerKhataRoutes(app: FastifyInstance, deps: KhataRoutesDeps): Promise<void> {
  app.get(
    "/api/v1/khata",
    {
      schema: {
        tags: ["Khata"],
        summary: "List active khata customers with live ledger balances and behavioral risk tiers"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const payload = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const businessDate = await computeShopBusinessDate(tx, auth.shopId);
        const summaryMap = await computeCustomerRiskSummaries(tx, auth.shopId, businessDate);
        const list = Array.from(summaryMap.values()).sort((a, b) => {
          const tierDiff = RISK_PRIORITY[a.riskTier] - RISK_PRIORITY[b.riskTier];
          if (tierDiff !== 0) return tierDiff;
          if (b.balancePaise !== a.balancePaise) return b.balancePaise - a.balancePaise;
          return a.displayName.localeCompare(b.displayName);
        });
        return KhataListResponseSchema.parse({ customers: list });
      });

      return reply.status(200).send(payload);
    }
  );

  app.get(
    "/api/v1/khata/:customerId",
    {
      schema: {
        tags: ["Khata"],
        summary: "Get customer khata summary, append-only ledger entries, and recent invoices"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const params = request.params as { customerId?: string };
      const customerId = params.customerId?.trim() ?? "";
      if (!UUID_REGEX.test(customerId)) {
        return reply.status(400).send({
          error: "Invalid customerId UUID",
          code: "INVALID_CUSTOMER_ID"
        });
      }

      try {
        const detail = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
          const businessDate = await computeShopBusinessDate(tx, auth.shopId);
          const summaryMap = await computeCustomerRiskSummaries(tx, auth.shopId, businessDate, [
            customerId
          ]);
          const customer = summaryMap.get(customerId);
          if (!customer) {
            throw new ApiHttpError(
              404,
              "CUSTOMER_NOT_FOUND",
              `Customer ${customerId} not found in this shop`
            );
          }

          const entryRows = await tx
            .select({
              id: ledgerEntries.id,
              entryType: ledgerEntries.entryType,
              direction: ledgerEntries.direction,
              paymentMode: ledgerEntries.paymentMode,
              amountPaise: ledgerEntries.amountPaise,
              dueDate: ledgerEntries.dueDate,
              entryDate: ledgerEntries.entryDate,
              invoiceId: ledgerEntries.invoiceId,
              billNumber: invoices.billNumber,
              note: ledgerEntries.note,
              createdAt: ledgerEntries.createdAt
            })
            .from(ledgerEntries)
            .leftJoin(
              invoices,
              and(eq(invoices.shopId, ledgerEntries.shopId), eq(invoices.id, ledgerEntries.invoiceId))
            )
            .where(
              and(
                eq(ledgerEntries.shopId, auth.shopId),
                eq(ledgerEntries.partyType, "CUSTOMER"),
                eq(ledgerEntries.customerId, customerId)
              )
            )
            .orderBy(desc(ledgerEntries.createdAt), desc(ledgerEntries.id))
            .limit(100);

          const invoiceRows = await tx
            .select()
            .from(invoices)
            .where(and(eq(invoices.shopId, auth.shopId), eq(invoices.customerId, customerId)))
            .orderBy(desc(invoices.createdAt))
            .limit(50);

          const invoiceIds = invoiceRows.map((inv) => inv.id);
          const itemsByInvoiceId = new Map<
            string,
            Array<{
              id: string;
              productNameSnapshot: string;
              unitLabelSnapshot: string;
              qtyBase: number;
              qtyReturnedBase: number;
              lineTotalPaise: number;
            }>
          >();

          if (invoiceIds.length > 0) {
            const itemRows = await tx
              .select()
              .from(invoiceItems)
              .where(
                and(
                  eq(invoiceItems.shopId, auth.shopId),
                  inArray(invoiceItems.invoiceId, invoiceIds)
                )
              )
              .orderBy(asc(invoiceItems.lineNo));

            for (const item of itemRows) {
              const mapped = {
                id: item.id,
                productNameSnapshot: item.productNameSnapshot,
                unitLabelSnapshot: item.unitLabelSnapshot,
                qtyBase: Number(item.qtyBase),
                qtyReturnedBase: Number(item.qtyReturnedBase),
                lineTotalPaise: Number(item.lineTotalPaise)
              };
              const list = itemsByInvoiceId.get(item.invoiceId);
              if (list) {
                list.push(mapped);
              } else {
                itemsByInvoiceId.set(item.invoiceId, [mapped]);
              }
            }
          }

          return KhataCustomerDetailSchema.parse({
            customer,
            entries: entryRows.map((row) => ({
              id: row.id,
              entryType: row.entryType,
              direction: row.direction as "DEBIT" | "CREDIT",
              paymentMode: row.paymentMode,
              amountPaise: Number(row.amountPaise),
              dueDate: row.dueDate ?? null,
              entryDate: row.entryDate,
              invoiceId: row.invoiceId ?? null,
              billNumber: row.billNumber ?? null,
              note: row.note ?? null,
              createdAt: row.createdAt.toISOString()
            })),
            invoices: invoiceRows.map((inv) => ({
              id: inv.id,
              billNumber: inv.billNumber,
              status: inv.status as "COMMITTED" | "PARTIALLY_RETURNED" | "VOIDED",
              totalPaise: Number(inv.totalPaise),
              cashPaidPaise: Number(inv.cashPaidPaise),
              upiPaidPaise: Number(inv.upiPaidPaise),
              udhaarPaise: Number(inv.udhaarPaise),
              businessDate: inv.businessDate,
              dueDate: inv.dueDate ?? null,
              items: itemsByInvoiceId.get(inv.id) ?? []
            }))
          });
        });

        return reply.status(200).send(detail);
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
    "/api/v1/khata/customers",
    {
      schema: {
        tags: ["Khata"],
        summary: "Create a new khata customer with optional aliases and opening balance"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const parsed = CreateCustomerRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid create customer request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const trimmedName = data.displayName.trim();
      const displayNorm = transliterateIndicToLatin(trimmedName);
      if (!trimmedName || !displayNorm) {
        return reply.status(400).send({
          error: "Customer displayName cannot be empty",
          code: "VALIDATION_ERROR"
        });
      }
      const normalizedPhone = data.phone?.trim() ? normalizePhone(data.phone) : null;
      const headerIdemKey = request.headers["idempotency-key"];
      const customerCodeFromIdem =
        typeof headerIdemKey === "string" && headerIdemKey.trim().length > 0
          ? `IDEM_${headerIdemKey.trim().slice(0, 48)}`
          : null;

      try {
        const customerSummary = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
          const businessDate = await computeShopBusinessDate(tx, auth.shopId);

          if (customerCodeFromIdem) {
            const [existingByCode] = await tx
              .select({ id: customers.id })
              .from(customers)
              .where(
                and(
                  eq(customers.shopId, auth.shopId),
                  eq(customers.customerCode, customerCodeFromIdem)
                )
              )
              .limit(1);
            if (existingByCode) {
              const summaryMap = await computeCustomerRiskSummaries(tx, auth.shopId, businessDate, [
                existingByCode.id
              ]);
              const summary = summaryMap.get(existingByCode.id);
              if (summary) {
                return { statusCode: 200 as const, customer: summary };
              }
            }
          }

          const [created] = await tx
            .insert(customers)
            .values({
              shopId: auth.shopId,
              ...(customerCodeFromIdem ? { customerCode: customerCodeFromIdem } : {}),
              displayName: trimmedName,
              displayNameNormalized: displayNorm,
              phone: normalizedPhone,
              preferredLang: data.preferredLang,
              creditLimitPaise: data.creditLimitPaise,
              billingCycleDay: data.billingCycleDay ?? null,
              isActive: true
            })
            .returning({ id: customers.id });

          if (!created) {
            throw new Error("Failed to insert customer");
          }

          const rawAliases = [trimmedName, ...data.aliases];
          const seenAliases = new Set<string>();
          const aliasRows: Array<{
            shopId: string;
            customerId: string;
            aliasText: string;
            aliasNormalized: string;
          }> = [];

          for (const rawAlias of rawAliases) {
            const trimmedAlias = rawAlias.trim();
            const normAlias = transliterateIndicToLatin(trimmedAlias);
            if (!trimmedAlias || !normAlias || seenAliases.has(normAlias)) {
              continue;
            }
            seenAliases.add(normAlias);
            aliasRows.push({
              shopId: auth.shopId,
              customerId: created.id,
              aliasText: trimmedAlias,
              aliasNormalized: normAlias
            });
          }

          if (aliasRows.length > 0) {
            await tx.insert(customerAliases).values(aliasRows);
          }

          if (data.openingBalancePaise > 0) {
            await tx.insert(ledgerEntries).values({
              shopId: auth.shopId,
              partyType: "CUSTOMER",
              customerId: created.id,
              entrySeq: 1,
              entryType: "OPENING_BALANCE",
              direction: "DEBIT",
              paymentMode: "NA",
              amountPaise: data.openingBalancePaise,
              entryDate: businessDate,
              note: "Opening khata balance"
            });
          }

          const summaryMap = await computeCustomerRiskSummaries(tx, auth.shopId, businessDate, [
            created.id
          ]);
          const summary = summaryMap.get(created.id);
          if (!summary) {
            throw new Error("Created customer summary missing");
          }
          return { statusCode: 201 as const, customer: summary };
        });

        return reply.status(customerSummary.statusCode).send({ customer: customerSummary.customer });
      } catch (err) {
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        const pgCode = extractPgErrorCode(err);
        if (pgCode === "23505") {
          return reply.status(409).send({
            error: "A customer with this phone number already exists in your shop",
            code: "CUSTOMER_PHONE_EXISTS"
          });
        }
        throw err;
      }
    }
  );
}
