"use client";

import {
  formatPaiseAsRupees,
  rupeesToPaise,
  type CashRegisterSummary,
  type CreateExpenseRequest,
  type ExpenseListResponse
} from "@voicekhata/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wallet
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import {
  ApiError,
  createExpense,
  fetchBootstrap,
  fetchExpenses,
  fetchRecentInvoices,
  reconcileEod
} from "../../lib/api-client";
import { offlineCounterDb } from "../../lib/offline-db";
import { enqueueNonSaleMutation, storeCacheDb } from "../../lib/store-cache-db";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import {
  VoidInvoiceDialog,
  type VoidableInvoiceInfo
} from "./void-invoice-dialog";

interface GallaTabProps {
  locale: AppLocale;
  shopId?: string;
  initialRegister?: CashRegisterSummary | null;
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
}

function buildSandboxExpenseList(): ExpenseListResponse {
  const today = new Date().toISOString().slice(0, 10);
  return {
    businessDate: today,
    totalCashExpensesPaise: 0,
    totalOwnerDrawPaise: 0,
    expenses: []
  };
}

function buildSandboxRegister(openingFloatPaise = 100000): CashRegisterSummary {
  return {
    id: "sandbox-register",
    businessDate: new Date().toISOString().slice(0, 10),
    openingFloatPaise,
    expectedCashPaise: openingFloatPaise,
    actualCashPaise: null,
    variancePaise: null,
    upiTotalPaise: 0,
    status: "OPEN"
  };
}

export function GallaTab({
  locale,
  shopId,
  initialRegister = null,
  isAuthenticated,
  isOnline,
  onDataChanged
}: GallaTabProps) {
  const labels = getFeatureLabels(locale);
  const [register, setRegister] = useState<CashRegisterSummary | null>(
    initialRegister ?? (!isAuthenticated ? buildSandboxRegister() : null)
  );
  const [expenseData, setExpenseData] = useState<ExpenseListResponse>(() =>
    buildSandboxExpenseList()
  );
  const [recentInvoices, setRecentInvoices] = useState<VoidableInvoiceInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add Expense form
  const [category, setCategory] = useState<"CASH_EXPENSE" | "OWNER_DRAW">("CASH_EXPENSE");
  const [paymentMode, setPaymentMode] = useState<"CASH" | "UPI">("CASH");
  const [amountRupees, setAmountRupees] = useState("");
  const [description, setDescription] = useState("");
  const [isSavingExpense, setIsSavingExpense] = useState(false);

  // EOD Reconcile form
  const [actualCashRupees, setActualCashRupees] = useState("");
  const [eodNotes, setEodNotes] = useState("");
  const [isReconciling, setIsReconciling] = useState(false);
  const hasPrefilledActualCashRef = useRef(false);

  // Void Invoice modal
  const [voidOpen, setVoidOpen] = useState(false);

  useEffect(() => {
    hasPrefilledActualCashRef.current = false;
  }, [shopId]);

  const loadGallaData = useCallback(async () => {
    setErrorMsg(null);
    if (!isAuthenticated || !shopId) {
      setRegister((prev) => prev ?? buildSandboxRegister());
      return;
    }

    setIsLoading(true);
    try {
      const [khataCaches, syncedDrafts] = await Promise.all([
        storeCacheDb.cachedKhataDetails.where("shopId").equals(shopId).toArray(),
        offlineCounterDb.pendingDrafts.where("shopId").equals(shopId).toArray()
      ]);

      const invoiceMap = new Map<string, VoidableInvoiceInfo>();
      for (const detailRow of khataCaches) {
        for (const inv of detailRow.detail.invoices) {
          if (inv.status !== "VOIDED") {
            invoiceMap.set(inv.id, {
              id: inv.id,
              billNumber: inv.billNumber,
              totalPaise: inv.totalPaise,
              items: inv.items.map((it) => ({
                id: it.id,
                productNameSnapshot: it.productNameSnapshot,
                unitLabelSnapshot: it.unitLabelSnapshot,
                qtyBase: it.qtyBase,
                qtyReturnedBase: it.qtyReturnedBase
              }))
            });
          }
        }
      }

      if (isOnline) {
        const [expensesRes, bootstrapRes, recentRes] = await Promise.all([
          fetchExpenses(),
          fetchBootstrap(),
          fetchRecentInvoices({ limit: 25 })
        ]);
        for (const inv of recentRes.invoices) {
          if (inv.status !== "VOIDED") {
            invoiceMap.set(inv.id, {
              id: inv.id,
              billNumber: inv.billNumber,
              totalPaise: inv.totalPaise,
              items: inv.items.map((it) => ({
                id: it.id,
                productNameSnapshot: it.productNameSnapshot,
                unitLabelSnapshot: it.unitLabelSnapshot,
                qtyBase: it.qtyBase,
                qtyReturnedBase: it.qtyReturnedBase
              }))
            });
          }
        }
        setExpenseData(expensesRes);
        setRegister(bootstrapRes.register);
        if (!hasPrefilledActualCashRef.current) {
          hasPrefilledActualCashRef.current = true;
          if (
            bootstrapRes.register.actualCashPaise !== undefined &&
            bootstrapRes.register.actualCashPaise !== null
          ) {
            setActualCashRupees(formatPaiseAsRupees(bootstrapRes.register.actualCashPaise));
          } else {
            setActualCashRupees(
              formatPaiseAsRupees(Math.max(0, bootstrapRes.register.expectedCashPaise))
            );
          }
        }
      }

      for (const d of syncedDrafts) {
        if (d.serverInvoiceId && !invoiceMap.has(d.serverInvoiceId)) {
          invoiceMap.set(d.serverInvoiceId, {
            id: d.serverInvoiceId,
            ...(d.billNumber ? { billNumber: d.billNumber } : {}),
            ...(d.subtotalPaise !== undefined ? { totalPaise: d.subtotalPaise } : {})
          });
        }
      }
      setRecentInvoices(Array.from(invoiceMap.values()));
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      }
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, isOnline, shopId]);

  useEffect(() => {
    void loadGallaData();
  }, [loadGallaData]);

  const handleAddExpense = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    const parsedVal = Number(amountRupees);
    if (!Number.isFinite(parsedVal) || parsedVal <= 0) {
      setErrorMsg("Enter an expense amount greater than ₹0.00.");
      return;
    }
    const trimmedDesc = description.trim();
    if (!trimmedDesc) {
      setErrorMsg("Enter a short description.");
      return;
    }

    const amountPaise = rupeesToPaise(parsedVal);
    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `exp-${Date.now()}`;

    const req: CreateExpenseRequest = {
      idempotencyKey,
      category,
      paymentMode,
      amountPaise,
      description: trimmedDesc.slice(0, 240),
      source: "MANUAL"
    };

    setIsSavingExpense(true);
    try {
      if (!isAuthenticated || !shopId) {
        const newRow = {
          id: `sandbox-exp-${Date.now()}`,
          category,
          paymentMode,
          amountPaise,
          description: trimmedDesc,
          expenseDate: new Date().toISOString().slice(0, 10),
          status: "COMMITTED" as const,
          createdAt: new Date().toISOString()
        };
        setExpenseData((prev) => ({
          ...prev,
          totalCashExpensesPaise:
            prev.totalCashExpensesPaise +
            (category === "CASH_EXPENSE" && paymentMode === "CASH" ? amountPaise : 0),
          totalOwnerDrawPaise:
            prev.totalOwnerDrawPaise + (category === "OWNER_DRAW" ? amountPaise : 0),
          expenses: [newRow, ...prev.expenses]
        }));
        if (paymentMode === "CASH") {
          setRegister((prev) =>
            prev
              ? { ...prev, expectedCashPaise: prev.expectedCashPaise - amountPaise }
              : prev
          );
        }
        setAmountRupees("");
        setDescription("");
        setNotice(`Recorded ${trimmedDesc} (₹${formatPaiseAsRupees(amountPaise)}) in Local Sandbox.`);
        return;
      }

      if (isOnline) {
        try {
          await createExpense(req);
          setAmountRupees("");
          setDescription("");
          setNotice(`Saved ₹${formatPaiseAsRupees(amountPaise)} ${category === "OWNER_DRAW" ? "Owner Draw" : "Expense"}.`);
          await loadGallaData();
          await onDataChanged?.();
          return;
        } catch (err) {
          if (
            err instanceof ApiError &&
            (err.status === 400 || err.status === 401 || err.status === 409 || err.status === 422)
          ) {
            setErrorMsg(err.message);
            return;
          }
        }
      }

      await enqueueNonSaleMutation({
        shopId,
        idempotencyKey,
        kind: "CREATE_EXPENSE",
        endpoint: "/api/v1/expenses",
        method: "POST",
        label: `${category === "OWNER_DRAW" ? "Owner Draw" : "Expense"}: ${trimmedDesc}`,
        payload: { ...req, source: "OFFLINE_SYNC" } as unknown as Record<string, unknown>
      });
      setAmountRupees("");
      setDescription("");
      await onDataChanged?.();
      setNotice(`Queued ₹${formatPaiseAsRupees(amountPaise)} expense for offline sync.`);
    } finally {
      setIsSavingExpense(false);
    }
  };

  const liveActualCashPaise = useMemo(() => {
    const val = Number(actualCashRupees);
    if (!Number.isFinite(val) || val < 0) return null;
    return rupeesToPaise(val);
  }, [actualCashRupees]);

  const liveVariancePaise = useMemo(() => {
    if (liveActualCashPaise === null || !register) return null;
    return liveActualCashPaise - register.expectedCashPaise;
  }, [liveActualCashPaise, register]);

  const handleReconcileEod = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    if (liveActualCashPaise === null) {
      setErrorMsg("Enter a valid actual cash count (₹0.00 or higher).");
      return;
    }

    setIsReconciling(true);
    try {
      if (!isAuthenticated || !shopId) {
        setRegister((prev) =>
          prev
            ? {
                ...prev,
                actualCashPaise: liveActualCashPaise,
                variancePaise: liveActualCashPaise - prev.expectedCashPaise,
                status: "CLOSED"
              }
            : prev
        );
        setNotice("Closed Sandbox Day Register.");
        return;
      }

      if (!isOnline) {
        setErrorMsg("Connect online to finalize End-of-Day Galla reconciliation.");
        return;
      }

      const trimmedNotes = eodNotes.trim();
      const updated = await reconcileEod({
        actualCashPaise: liveActualCashPaise,
        ...(register?.businessDate ? { businessDate: register.businessDate } : {}),
        ...(trimmedNotes ? { notes: trimmedNotes.slice(0, 400) } : {})
      });
      setRegister(updated);
      await onDataChanged?.();
      setNotice(
        `Day closed (${updated.businessDate}). Variance: ₹${formatPaiseAsRupees(updated.variancePaise ?? 0)}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to reconcile EOD drawer.");
    } finally {
      setIsReconciling(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{labels.galla.title}</h2>
          <p className="text-base text-slate-600">{labels.galla.subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setVoidOpen(true)}
            className="min-h-[48px] px-4 text-sm text-red-700 hover:bg-red-50"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {labels.galla.voidInvoiceBtn}
          </Button>
          {isAuthenticated ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadGallaData()}
              disabled={isLoading}
              className="min-h-[48px] px-4 text-sm"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base font-medium text-emerald-900">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-base font-medium text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {/* Cash Drawer Summary */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <h3 className="text-lg font-bold text-slate-900">
              Galla Summary {register?.businessDate ? `(${register.businessDate})` : ""}
            </h3>
          </div>
          {register ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                register.status === "CLOSED"
                  ? "bg-slate-200 text-slate-800"
                  : "bg-emerald-100 text-emerald-900"
              }`}
            >
              {register.status === "CLOSED" ? (
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {register.status}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="text-sm font-medium text-slate-600">{labels.galla.openingFloat}</p>
            <p className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
              ₹{formatPaiseAsRupees(register?.openingFloatPaise ?? 0)}
            </p>
          </div>
          <div className="rounded-xl bg-emerald-50 p-4">
            <p className="text-sm font-medium text-emerald-800">{labels.galla.expectedCash}</p>
            <p className="mt-1 text-2xl font-bold text-emerald-900 tabular-nums">
              ₹{formatPaiseAsRupees(register?.expectedCashPaise ?? 0)}
            </p>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="text-sm font-medium text-slate-600">{labels.galla.upiTotal}</p>
            <p className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
              ₹{formatPaiseAsRupees(register?.upiTotalPaise ?? 0)}
            </p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Add Expense / Owner Draw */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Receipt className="h-5 w-5 text-amber-700" aria-hidden="true" />
            <h3 className="text-lg font-bold text-slate-900">{labels.galla.addExpenseTitle}</h3>
          </div>

          <form onSubmit={(e) => void handleAddExpense(e)} className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(["CASH_EXPENSE", "OWNER_DRAW"] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`min-h-[48px] rounded-xl border px-3.5 text-sm font-semibold ${
                    category === cat
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-800"
                  }`}
                >
                  {cat === "CASH_EXPENSE" ? "Shop Expense" : "Owner Draw"}
                </button>
              ))}
              {(["CASH", "UPI"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPaymentMode(mode)}
                  className={`min-h-[48px] rounded-xl border px-3.5 text-sm font-semibold ${
                    paymentMode === mode
                      ? "border-emerald-700 bg-emerald-700 text-white"
                      : "border-slate-300 bg-white text-slate-800"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">Amount (₹)</span>
              <input
                type="number"
                min={0.01}
                step="0.01"
                required
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                placeholder="150.00"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">Description</span>
              <input
                type="text"
                required
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Chai / Tempo bhada / Home draw"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            <Button
              type="submit"
              disabled={isSavingExpense}
              className="min-h-[48px] w-full text-base"
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
              {isSavingExpense ? "Saving..." : labels.galla.saveExpense}
            </Button>
          </form>
        </section>

        {/* Close Day / Reconcile Drawer */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <h3 className="text-lg font-bold text-slate-900">{labels.galla.eodTitle}</h3>
          </div>

          <form onSubmit={(e) => void handleReconcileEod(e)} className="space-y-4">
            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">
                {labels.galla.actualCashLabel}
              </span>
              <input
                type="number"
                min={0}
                step="0.01"
                required
                value={actualCashRupees}
                onChange={(e) => setActualCashRupees(e.target.value)}
                placeholder="0.00"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base font-bold text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
              />
            </label>

            {liveVariancePaise !== null ? (
              <div
                className={`flex items-center justify-between rounded-xl border px-4 py-3 text-base font-semibold tabular-nums ${
                  liveVariancePaise === 0
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                    : liveVariancePaise > 0
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-red-300 bg-red-50 text-red-900"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {liveVariancePaise === 0 ? (
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                  )}
                  {labels.galla.liveVariance} (
                  {liveVariancePaise === 0
                    ? "Exact Match"
                    : liveVariancePaise > 0
                      ? "Excess"
                      : "Shortage"}
                  )
                </span>
                <span>
                  {liveVariancePaise > 0 ? "+" : ""}₹{formatPaiseAsRupees(liveVariancePaise)}
                </span>
              </div>
            ) : null}

            <label className="block space-y-1">
              <span className="text-base font-medium text-slate-800">Closing Notes (Optional)</span>
              <input
                type="text"
                maxLength={400}
                value={eodNotes}
                onChange={(e) => setEodNotes(e.target.value)}
                placeholder="e.g. Loose coins counted separately"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            <Button
              type="submit"
              disabled={isReconciling}
              className="min-h-[48px] w-full text-base"
            >
              <Lock className="h-5 w-5" aria-hidden="true" />
              {isReconciling ? "Reconciling..." : labels.galla.closeDayBtn}
            </Button>
          </form>
        </section>
      </div>

      {/* Today's Expenses List */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold text-slate-900">
            {labels.galla.todayExpenses} ({expenseData.expenses.length})
          </h3>
          <div className="flex flex-wrap gap-4 text-sm font-semibold text-slate-700 tabular-nums">
            <span>
              Cash Expenses: ₹{formatPaiseAsRupees(expenseData.totalCashExpensesPaise)}
            </span>
            <span>Owner Draws: ₹{formatPaiseAsRupees(expenseData.totalOwnerDrawPaise)}</span>
          </div>
        </div>

        {expenseData.expenses.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-base text-slate-500">
            No expenses or owner draws recorded for {expenseData.businessDate}.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
            {expenseData.expenses.map((exp) => (
              <div
                key={exp.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-slate-900">
                      {exp.description}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        exp.category === "OWNER_DRAW"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-slate-100 text-slate-800"
                      }`}
                    >
                      {exp.category === "OWNER_DRAW" ? "OWNER DRAW" : "EXPENSE"} · {exp.paymentMode}
                    </span>
                  </div>
                  <p className="text-sm text-slate-500">
                    {new Date(exp.createdAt).toLocaleString("en-IN")} · {exp.status}
                  </p>
                </div>
                <span className="text-base font-bold text-red-700 tabular-nums">
                  -₹{formatPaiseAsRupees(exp.amountPaise)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <VoidInvoiceDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        recentInvoices={recentInvoices}
        isAuthenticated={isAuthenticated}
        isOnline={isOnline}
        {...(shopId ? { shopId } : {})}
        onVoided={async () => {
          await loadGallaData();
          await onDataChanged?.();
          setNotice("Invoice void/return processed.");
        }}
      />
    </div>
  );
}
