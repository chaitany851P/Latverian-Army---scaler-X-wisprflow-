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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-stone-950">
            {labels.galla.title}
          </h2>
          <p className="mt-0.5 text-sm text-stone-600">{labels.galla.subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setVoidOpen(true)}
            className="min-h-[44px] px-4 text-sm text-red-700 hover:bg-red-50"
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
              className="min-h-[44px] px-4 text-sm"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {labels.common.refresh}
            </Button>
          ) : null}
        </div>
      </div>

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {/* Cash Drawer Summary Bar */}
      <section className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-[0_2px_8px_rgba(28,25,23,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 bg-[#FAF9F6] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-stone-900">
              {labels.galla.summaryTitle} {register?.businessDate ? `· ${register.businessDate}` : ""}
            </h3>
          </div>
          {register ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                register.status === "CLOSED"
                  ? "bg-stone-200 text-stone-800"
                  : "bg-emerald-100 text-emerald-900"
              }`}
            >
              {register.status === "CLOSED" ? (
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {register.status === "CLOSED" ? labels.galla.statusClosed : labels.galla.statusOpen}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-3">
          <div className="rounded-xl border border-stone-200 bg-[#F7F6F2] p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
              {labels.galla.openingFloat}
            </p>
            <p className="vk-mono-num mt-1.5 text-xl font-extrabold text-stone-950">
              ₹{formatPaiseAsRupees(register?.openingFloatPaise ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
              {labels.galla.expectedCash}
            </p>
            <p className="vk-mono-num mt-1.5 text-2xl font-extrabold text-emerald-950">
              ₹{formatPaiseAsRupees(register?.expectedCashPaise ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-[#F7F6F2] p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
              {labels.galla.upiTotal}
            </p>
            <p className="vk-mono-num mt-1.5 text-xl font-extrabold text-stone-950">
              ₹{formatPaiseAsRupees(register?.upiTotalPaise ?? 0)}
            </p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Add Expense / Owner Draw */}
        <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-2 border-b border-stone-100 pb-3">
            <Receipt className="h-4 w-4 text-amber-700" aria-hidden="true" />
            <h3 className="text-base font-bold text-stone-950">{labels.galla.addExpenseTitle}</h3>
          </div>

          <form onSubmit={(e) => void handleAddExpense(e)} className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(["CASH_EXPENSE", "OWNER_DRAW"] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`min-h-[42px] cursor-pointer rounded-xl border px-3.5 text-xs font-bold transition-all active:scale-[0.985] ${
                    category === cat
                      ? "border-stone-900 bg-stone-900 text-white"
                      : "border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
                  }`}
                >
                  {cat === "CASH_EXPENSE" ? labels.galla.shopExpenseBtn : labels.galla.ownerDrawBtn}
                </button>
              ))}
              {(["CASH", "UPI"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPaymentMode(mode)}
                  className={`min-h-[42px] cursor-pointer rounded-xl border px-3.5 text-xs font-bold transition-all active:scale-[0.985] ${
                    paymentMode === mode
                      ? "border-emerald-700 bg-emerald-700 text-white"
                      : "border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <label className="block space-y-1">
              <span className="text-sm font-semibold text-stone-800">
                {labels.common.amountRupees}
              </span>
              <input
                type="number"
                min={0.01}
                step="0.01"
                required
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                placeholder="150.00"
                className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-base font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-sm font-semibold text-stone-800">
                {labels.common.description}
              </span>
              <input
                type="text"
                required
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={labels.galla.descPlaceholder}
                className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
              />
            </label>

            <Button
              type="submit"
              disabled={isSavingExpense}
              className="min-h-[48px] w-full text-base"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {isSavingExpense ? labels.common.saving : labels.galla.saveExpense}
            </Button>
          </form>
        </section>

        {/* Close Day / Reconcile Drawer */}
        <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
          <div className="flex items-center gap-2 border-b border-stone-100 pb-3">
            <Lock className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <h3 className="text-base font-bold text-stone-950">{labels.galla.eodTitle}</h3>
          </div>

          <form onSubmit={(e) => void handleReconcileEod(e)} className="space-y-4">
            <label className="block space-y-1">
              <span className="text-sm font-semibold text-stone-800">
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
                className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-base font-extrabold text-stone-950 focus:border-emerald-700 focus:outline-none"
              />
            </label>

            {liveVariancePaise !== null ? (
              <div
                className={`vk-mono-num flex items-center justify-between rounded-xl border px-4 py-3 text-sm font-bold ${
                  liveVariancePaise === 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : liveVariancePaise > 0
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-red-300 bg-red-50 text-red-900"
                }`}
              >
                <span className="inline-flex items-center gap-2 font-sans">
                  {liveVariancePaise === 0 ? (
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  )}
                  {labels.galla.liveVariance} (
                  {liveVariancePaise === 0
                    ? labels.galla.exactMatch
                    : liveVariancePaise > 0
                      ? labels.galla.excess
                      : labels.galla.shortage}
                  )
                </span>
                <span>
                  {liveVariancePaise > 0 ? "+" : ""}₹{formatPaiseAsRupees(liveVariancePaise)}
                </span>
              </div>
            ) : null}

            <label className="block space-y-1">
              <span className="text-sm font-semibold text-stone-800">
                {labels.common.closingNotesOptional}
              </span>
              <input
                type="text"
                maxLength={400}
                value={eodNotes}
                onChange={(e) => setEodNotes(e.target.value)}
                placeholder={labels.galla.notesPlaceholder}
                className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
              />
            </label>

            <Button
              type="submit"
              variant="ink"
              disabled={isReconciling}
              className="min-h-[48px] w-full text-base"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              {isReconciling ? labels.galla.reconciling : labels.galla.closeDayBtn}
            </Button>
          </form>
        </section>
      </div>

      {/* Today's Expenses List */}
      <section className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <h3 className="text-base font-bold text-stone-950">
            {labels.galla.todayExpenses} ({expenseData.expenses.length})
          </h3>
          <div className="vk-mono-num flex flex-wrap gap-4 text-xs font-bold text-stone-700">
            <span>
              {labels.galla.cashExpensesLabel}: ₹{formatPaiseAsRupees(expenseData.totalCashExpensesPaise)}
            </span>
            <span>
              {labels.galla.ownerDrawsLabel}: ₹{formatPaiseAsRupees(expenseData.totalOwnerDrawPaise)}
            </span>
          </div>
        </div>

        {expenseData.expenses.length === 0 ? (
          <p className="rounded-xl border border-dashed border-stone-300 bg-[#FAF9F6] p-5 text-center text-sm text-stone-500">
            {labels.galla.noExpensesMsg} {expenseData.businessDate}.
          </p>
        ) : (
          <div className="divide-y divide-stone-200 rounded-xl border border-stone-200">
            {expenseData.expenses.map((exp) => (
              <div
                key={exp.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-stone-950">
                      {exp.description}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        exp.category === "OWNER_DRAW"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-stone-100 text-stone-800"
                      }`}
                    >
                      {exp.category === "OWNER_DRAW"
                        ? labels.galla.ownerDrawBtn
                        : labels.galla.shopExpenseBtn}{" "}
                      · {exp.paymentMode}
                    </span>
                  </div>
                  <p className="vk-mono-num text-xs text-stone-500">
                    {new Date(exp.createdAt).toLocaleString("en-IN")} · {exp.status}
                  </p>
                </div>
                <span className="vk-mono-num text-sm font-extrabold text-red-700">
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
