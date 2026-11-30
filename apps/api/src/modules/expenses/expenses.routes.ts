import {
  cashExpenses,
  customers,
  dailyCashRegisters,
  gallaHistoryEvents,
  invoiceItems,
  invoices,
  shops,
  withShopTx,
  type DbHandle
} from "@voicekhata/db";
import {
  CreateExpenseRequestSchema,
  EodReconcileRequestSchema,
  EodReconcileResponseSchema,
  ExpenseListResponseSchema,
  GallaAdjustRequestSchema,
  GallaHistoryResponseSchema,
  GallaSettingsUpdateRequestSchema,
  type CashRegisterSummary,
  type EodReconcileResponse
} from "@voicekhata/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireShopAuth } from "../../lib/auth.js";
import {
  acquireIdempotencyRecord,
  ApiHttpError,
  assertRegisterOpen,
  completeIdempotencyRecord,
  computeLiveRegisterTotals,
  computeShopBusinessDate,
  getOrOpenDailyRegister,
  hashRequestPayload,
  sendApiError
} from "../../lib/shop-math.js";

export interface ExpensesRoutesDeps {
  dbHandle: DbHandle | null;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export async function registerExpensesRoutes(
  app: FastifyInstance,
  deps: ExpensesRoutesDeps
): Promise<void> {
  app.get(
    "/api/v1/expenses",
    {
      schema: {
        tags: ["Expenses"],
        summary: "List galla cash expenses and owner draws for the shop business date"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const query = request.query as { businessDate?: string };
      if (query.businessDate !== undefined && !DATE_REGEX.test(query.businessDate)) {
        return reply.status(400).send({
          error: "businessDate must be in YYYY-MM-DD format",
          code: "INVALID_DATE"
        });
      }

      const payload = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const targetDate = query.businessDate ?? (await computeShopBusinessDate(tx, auth.shopId));

        const rows = await tx
          .select()
          .from(cashExpenses)
          .where(
            and(eq(cashExpenses.shopId, auth.shopId), eq(cashExpenses.expenseDate, targetDate))
          )
          .orderBy(desc(cashExpenses.createdAt), desc(cashExpenses.id));

        let totalCashExpensesPaise = 0;
        let totalOwnerDrawPaise = 0;

        for (const row of rows) {
          if (row.status !== "COMMITTED") continue;
          const amt = Number(row.amountPaise);
          if (row.category === "CASH_EXPENSE") {
            totalCashExpensesPaise += amt;
          } else if (row.category === "OWNER_DRAW") {
            totalOwnerDrawPaise += amt;
          }
        }

        return ExpenseListResponseSchema.parse({
          businessDate: targetDate,
          totalCashExpensesPaise,
          totalOwnerDrawPaise,
          expenses: rows.map((row) => ({
            id: row.id,
            category: row.category as "CASH_EXPENSE" | "OWNER_DRAW",
            paymentMode: row.paymentMode as "CASH" | "UPI",
            amountPaise: Number(row.amountPaise),
            description: row.description,
            expenseDate: row.expenseDate,
            status: row.status as "COMMITTED" | "VOIDED",
            createdAt: row.createdAt.toISOString()
          }))
        });
      });

      return reply.status(200).send(payload);
    }
  );

  app.get(
    "/api/v1/invoices",
    {
      schema: {
        tags: ["Transactions"],
        summary: "List recent committed, partially returned, or voided invoices for the shop"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const query = request.query as { businessDate?: string; limit?: string };
      if (query.businessDate !== undefined && !DATE_REGEX.test(query.businessDate)) {
        return reply.status(400).send({
          error: "businessDate must be in YYYY-MM-DD format",
          code: "INVALID_DATE"
        });
      }

      const parsedLimit = query.limit ? Number(query.limit) : 30;
      const limit = Number.isFinite(parsedLimit)
        ? Math.max(1, Math.min(100, Math.floor(parsedLimit)))
        : 30;

      const list = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const whereCond = query.businessDate
          ? and(eq(invoices.shopId, auth.shopId), eq(invoices.businessDate, query.businessDate))
          : eq(invoices.shopId, auth.shopId);

        const invoiceRows = await tx
          .select({
            id: invoices.id,
            billNumber: invoices.billNumber,
            status: invoices.status,
            customerId: invoices.customerId,
            customerName: customers.displayName,
            totalPaise: invoices.totalPaise,
            cashPaidPaise: invoices.cashPaidPaise,
            upiPaidPaise: invoices.upiPaidPaise,
            udhaarPaise: invoices.udhaarPaise,
            changeReturnedPaise: invoices.changeReturnedPaise,
            voidRefundCashPaise: invoices.voidRefundCashPaise,
            voidRefundUpiPaise: invoices.voidRefundUpiPaise,
            businessDate: invoices.businessDate,
            dueDate: invoices.dueDate,
            createdAt: invoices.createdAt
          })
          .from(invoices)
          .leftJoin(
            customers,
            and(eq(customers.shopId, invoices.shopId), eq(customers.id, invoices.customerId))
          )
          .where(whereCond)
          .orderBy(desc(invoices.createdAt))
          .limit(limit);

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
              and(eq(invoiceItems.shopId, auth.shopId), inArray(invoiceItems.invoiceId, invoiceIds))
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
            const existingList = itemsByInvoiceId.get(item.invoiceId);
            if (existingList) {
              existingList.push(mapped);
            } else {
              itemsByInvoiceId.set(item.invoiceId, [mapped]);
            }
          }
        }

        return invoiceRows.map((inv) => ({
          id: inv.id,
          billNumber: inv.billNumber,
          status: inv.status,
          customerId: inv.customerId ?? null,
          customerName: inv.customerName ?? null,
          totalPaise: Number(inv.totalPaise),
          cashPaidPaise: Number(inv.cashPaidPaise),
          upiPaidPaise: Number(inv.upiPaidPaise),
          udhaarPaise: Number(inv.udhaarPaise),
          changeReturnedPaise: Number(inv.changeReturnedPaise),
          voidRefundCashPaise: Number(inv.voidRefundCashPaise),
          voidRefundUpiPaise: Number(inv.voidRefundUpiPaise),
          businessDate: inv.businessDate,
          dueDate: inv.dueDate ?? null,
          createdAt: inv.createdAt.toISOString(),
          items: itemsByInvoiceId.get(inv.id) ?? []
        }));
      });

      return reply.status(200).send({ invoices: list });
    }
  );

  app.post(
    "/api/v1/expenses",
    {
      schema: {
        tags: ["Expenses"],
        summary: "Idempotently record a Chhota Kharcha (CASH_EXPENSE) or Owner Draw (OWNER_DRAW)"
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

      const parsed = CreateExpenseRequestSchema.safeParse(rawBody);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid expense request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const requestHash = hashRequestPayload({
        category: data.category,
        paymentMode: data.paymentMode,
        amountPaise: data.amountPaise,
        description: data.description.trim(),
        source: data.source
      });

      const shopId = auth.shopId;

      try {
        const result = await withShopTx(deps.dbHandle.db, shopId, async (tx) => {
          const idem = await acquireIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            intent: "EXPENSE",
            requestHash
          });

          if (idem.kind === "CONFLICT_HASH_MISMATCH") {
            throw new ApiHttpError(
              422,
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key already used with a different expense payload"
            );
          }
          if (idem.kind === "IN_PROGRESS") {
            throw new ApiHttpError(
              409,
              "IDEMPOTENCY_IN_PROGRESS",
              "Expense request with this idempotency key is already in progress"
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
          await assertRegisterOpen(tx, shopId, businessDate);

          const [created] = await tx
            .insert(cashExpenses)
            .values({
              shopId,
              idempotencyKey: data.idempotencyKey,
              category: data.category,
              paymentMode: data.paymentMode,
              amountPaise: data.amountPaise,
              description: data.description.trim(),
              rawTranscript: data.rawTranscript ?? null,
              source: data.source,
              expenseDate: businessDate,
              status: "COMMITTED"
            })
            .returning();

          if (!created) {
            throw new Error("Failed to insert cash expense");
          }

          const responseBody = {
            idempotentReplay: false,
            expense: {
              id: created.id,
              category: created.category,
              paymentMode: created.paymentMode,
              amountPaise: Number(created.amountPaise),
              description: created.description,
              expenseDate: created.expenseDate,
              status: created.status,
              createdAt: created.createdAt.toISOString()
            }
          };

          await completeIdempotencyRecord(tx, {
            shopId,
            idempotencyKey: data.idempotencyKey,
            targetTable: "cash_expenses",
            targetId: created.id,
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
    "/api/v1/copilot/eod/reconcile",
    {
      schema: {
        tags: ["Expenses", "Copilot"],
        summary: "Reconcile EOD cash drawer using exact double-count-free expected cash formula"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const parsed = EodReconcileRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid EOD reconcile request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const shopId = auth.shopId;

      try {
        const response: EodReconcileResponse = await withShopTx(
          deps.dbHandle.db,
          shopId,
          async (tx) => {
            const targetDate = data.businessDate ?? (await computeShopBusinessDate(tx, shopId));
            const register = await getOrOpenDailyRegister(tx, shopId, targetDate);

            const lockRes = await tx.execute(sql`
              SELECT status
              FROM daily_cash_registers
              WHERE shop_id = ${shopId}::uuid
                AND business_date = ${targetDate}::date
              FOR UPDATE
            `);
            const lockedStatus = (lockRes.rows[0] as { status?: string } | undefined)?.status;
            if (lockedStatus === "CLOSED" || register.status === "CLOSED") {
              throw new ApiHttpError(
                409,
                "REGISTER_ALREADY_CLOSED",
                `Cash register for ${targetDate} is already closed`
              );
            }

            const { expectedCashPaise, upiTotalPaise } = await computeLiveRegisterTotals(
              tx,
              shopId,
              targetDate,
              register.openingFloatPaise
            );

            const [updated] = await tx
              .update(dailyCashRegisters)
              .set({
                expectedCashPaise,
                actualCashPaise: data.actualCashPaise,
                upiTotalPaise,
                status: "CLOSED",
                closedAt: new Date(),
                notes: data.notes?.trim() ?? null
              })
              .where(
                and(
                  eq(dailyCashRegisters.shopId, shopId),
                  eq(dailyCashRegisters.businessDate, targetDate)
                )
              )
              .returning();

            if (!updated) {
              throw new Error(`Failed to close daily cash register for ${shopId} on ${targetDate}`);
            }

            return EodReconcileResponseSchema.parse({
              id: updated.id,
              businessDate: updated.businessDate,
              openingFloatPaise: Number(updated.openingFloatPaise),
              expectedCashPaise: Number(updated.expectedCashPaise ?? expectedCashPaise),
              actualCashPaise:
                updated.actualCashPaise !== null ? Number(updated.actualCashPaise) : null,
              variancePaise: updated.variancePaise !== null ? Number(updated.variancePaise) : null,
              upiTotalPaise: Number(updated.upiTotalPaise ?? upiTotalPaise),
              status: updated.status === "CLOSED" ? "CLOSED" : "OPEN"
            });
          }
        );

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

  app.get(
    "/api/v1/galla/history",
    { schema: { tags: ["Expenses"], summary: "Retrieve today and historical daily Galla registers, audit events, and reset settings" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;

      const queryDate = (request.query as { date?: string }).date?.trim();
      if (queryDate && !DATE_REGEX.test(queryDate)) {
        return reply.status(400).send({ error: "date must be YYYY-MM-DD", code: "INVALID_DATE" });
      }

      const payload = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        const todayDate = await computeShopBusinessDate(tx, auth.shopId);
        const selectedDate = queryDate ?? todayDate;

        const [shopRow] = await tx
          .select({
            gallaResetMode: shops.gallaResetMode,
            gallaCustomResetPaise: shops.gallaCustomResetPaise,
            gallaMinThresholdPaise: shops.gallaMinThresholdPaise,
            timezone: shops.timezone
          })
          .from(shops)
          .where(eq(shops.id, auth.shopId))
          .limit(1);

        const resetMode: "ZERO" | "CUSTOM" | "CARRY_FORWARD" =
          shopRow?.gallaResetMode === "CUSTOM" || shopRow?.gallaResetMode === "CARRY_FORWARD"
            ? shopRow.gallaResetMode
            : "ZERO";
        const minThresholdPaise = Math.max(0, Number(shopRow?.gallaMinThresholdPaise ?? 0));

        const todayRegister = await getOrOpenDailyRegister(tx, auth.shopId, todayDate);

        let selectedRegister: CashRegisterSummary | null = null;
        if (selectedDate === todayDate) {
          selectedRegister = todayRegister;
        } else {
          const [regRow] = await tx
            .select()
            .from(dailyCashRegisters)
            .where(and(eq(dailyCashRegisters.shopId, auth.shopId), eq(dailyCashRegisters.businessDate, selectedDate)))
            .limit(1);
          if (regRow) {
            const totals =
              regRow.status === "CLOSED" && regRow.expectedCashPaise !== null && regRow.upiTotalPaise !== null
                ? { expectedCashPaise: Number(regRow.expectedCashPaise), upiTotalPaise: Number(regRow.upiTotalPaise) }
                : await computeLiveRegisterTotals(tx, auth.shopId, regRow.businessDate, Number(regRow.openingFloatPaise));
            selectedRegister = {
              id: regRow.id,
              businessDate: regRow.businessDate,
              openingFloatPaise: Number(regRow.openingFloatPaise),
              expectedCashPaise: totals.expectedCashPaise,
              actualCashPaise: regRow.actualCashPaise !== null ? Number(regRow.actualCashPaise) : null,
              variancePaise: regRow.variancePaise !== null ? Number(regRow.variancePaise) : null,
              upiTotalPaise: totals.upiTotalPaise,
              status: regRow.status === "CLOSED" ? "CLOSED" : "OPEN",
              minThresholdPaise,
              isBelowThreshold: minThresholdPaise > 0 && totals.expectedCashPaise < minThresholdPaise,
              resetMode
            };
          }
        }

        const recentRegRows = await tx
          .select()
          .from(dailyCashRegisters)
          .where(eq(dailyCashRegisters.shopId, auth.shopId))
          .orderBy(desc(dailyCashRegisters.businessDate))
          .limit(60);

        const registers: CashRegisterSummary[] = [];
        for (const r of recentRegRows) {
          if (r.businessDate === todayDate) {
            registers.push(todayRegister);
            continue;
          }
          const totals =
            r.status === "CLOSED" && r.expectedCashPaise !== null && r.upiTotalPaise !== null
              ? { expectedCashPaise: Number(r.expectedCashPaise), upiTotalPaise: Number(r.upiTotalPaise) }
              : await computeLiveRegisterTotals(tx, auth.shopId, r.businessDate, Number(r.openingFloatPaise));
          registers.push({
            id: r.id,
            businessDate: r.businessDate,
            openingFloatPaise: Number(r.openingFloatPaise),
            expectedCashPaise: totals.expectedCashPaise,
            actualCashPaise: r.actualCashPaise !== null ? Number(r.actualCashPaise) : null,
            variancePaise: r.variancePaise !== null ? Number(r.variancePaise) : null,
            upiTotalPaise: totals.upiTotalPaise,
            status: r.status === "CLOSED" ? "CLOSED" : "OPEN",
            minThresholdPaise,
            isBelowThreshold: minThresholdPaise > 0 && totals.expectedCashPaise < minThresholdPaise,
            resetMode
          });
        }

        const eventRows = await tx
          .select()
          .from(gallaHistoryEvents)
          .where(
            and(
              eq(gallaHistoryEvents.shopId, auth.shopId),
              ...(queryDate ? [eq(gallaHistoryEvents.businessDate, queryDate)] : [])
            )
          )
          .orderBy(desc(gallaHistoryEvents.createdAt), desc(gallaHistoryEvents.id))
          .limit(100);

        return GallaHistoryResponseSchema.parse({
          todayRegister,
          selectedDate,
          selectedRegister,
          registers,
          events: eventRows.map((ev) => ({
            id: ev.id,
            businessDate: ev.businessDate,
            eventType: ev.eventType,
            amountDeltaPaise: Number(ev.amountDeltaPaise),
            balanceAfterPaise: Number(ev.balanceAfterPaise),
            note: ev.note,
            createdAt: ev.createdAt.toISOString()
          })),
          settings: {
            resetMode,
            customResetPaise: Number(shopRow?.gallaCustomResetPaise ?? 0),
            minThresholdPaise,
            timezone: shopRow?.timezone ?? "Asia/Kolkata"
          }
        });
      });

      return reply.status(200).send(payload);
    }
  );

  app.post(
    "/api/v1/galla/adjust",
    { schema: { tags: ["Expenses"], summary: "Add or adjust opening cash float directly in DB for an open day" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const parsed = GallaAdjustRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid adjustment payload", code: "VALIDATION_ERROR", issues: parsed.error.issues });
      }
      const d = parsed.data;
      try {
        const register = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
          const targetDate = d.businessDate ?? (await computeShopBusinessDate(tx, auth.shopId));
          const current = await assertRegisterOpen(tx, auth.shopId, targetDate);
          await tx.execute(sql`
            SELECT id FROM daily_cash_registers
            WHERE shop_id = ${auth.shopId}::uuid AND id = ${current.id}::uuid
            FOR UPDATE
          `);
          const nextFloat = current.openingFloatPaise + d.amountPaise;
          if (nextFloat < 0) {
            throw new ApiHttpError(
              400,
              "OPENING_FLOAT_UNDERFLOW",
              `Adjustment would reduce opening float below ₹0.00 (current opening float: ${current.openingFloatPaise} paise)`
            );
          }
          await tx
            .update(dailyCashRegisters)
            .set({ openingFloatPaise: nextFloat })
            .where(and(eq(dailyCashRegisters.shopId, auth.shopId), eq(dailyCashRegisters.id, current.id)));

          const after = await getOrOpenDailyRegister(tx, auth.shopId, targetDate);
          await tx.insert(gallaHistoryEvents).values({
            shopId: auth.shopId,
            registerId: current.id,
            businessDate: targetDate,
            eventType: "CASH_ADJUST",
            amountDeltaPaise: d.amountPaise,
            balanceAfterPaise: after.expectedCashPaise,
            note: d.reason.trim(),
            ...(auth.userId ? { createdByUserId: auth.userId } : {})
          });
          return after;
        });
        return reply.status(200).send({ register });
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
    "/api/v1/galla/settings",
    { schema: { tags: ["Expenses"], summary: "Configure daily Galla auto-reset mode and minimum threshold" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) return;
      const parsed = GallaSettingsUpdateRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid Galla settings", code: "VALIDATION_ERROR", issues: parsed.error.issues });
      }
      const d = parsed.data;
      const updated = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        await tx
          .update(shops)
          .set({
            gallaResetMode: d.resetMode,
            gallaCustomResetPaise: d.customResetPaise,
            gallaMinThresholdPaise: d.minThresholdPaise,
            updatedAt: new Date()
          })
          .where(eq(shops.id, auth.shopId));
        const today = await computeShopBusinessDate(tx, auth.shopId);
        return getOrOpenDailyRegister(tx, auth.shopId, today);
      });
      return reply.status(200).send({
        settings: d,
        todayRegister: updated
      });
    }
  );
}
