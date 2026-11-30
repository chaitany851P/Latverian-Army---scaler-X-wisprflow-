"use client";

import {
  formatPaiseAsRupees,
  rupeesToPaise,
  type CashRegisterSummary,
  type CreateExpenseRequest,
  type ExpenseListResponse,
  type GallaHistoryResponse,
  type GallaResetMode
} from "@voicekhata/shared";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  History,
  Lock,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Wallet
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import {
  adjustGalla,
  ApiError,
  createExpense,
  fetchExpenses,
  fetchGallaHistory,
  fetchRecentInvoices,
  isOfflineNetworkError,
  reconcileEod,
  updateGallaSettings
} from "../../lib/api-client";
import { enqueueNonSaleMutation } from "../../lib/store-cache-db";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import { VoidInvoiceDialog, type VoidableInvoiceInfo } from "./void-invoice-dialog";

interface GallaTabProps {
  locale: AppLocale;
  shopId?: string;
  initialRegister?: CashRegisterSummary | null;
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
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
  const ent = getEnterpriseLabels(locale);

  const [register, setRegister] = useState<CashRegisterSummary | null>(initialRegister);
  const [historyData, setHistoryData] = useState<GallaHistoryResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const selectedDateRef = useRef<string>("");
  const [expenseData, setExpenseData] = useState<ExpenseListResponse | null>(null);
  const [recentInvoices, setRecentInvoices] = useState<VoidableInvoiceInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add Expense form (pure direct numeric entry, zero ++/-- steppers)
  const [category, setCategory] = useState<"CASH_EXPENSE" | "OWNER_DRAW">("CASH_EXPENSE");
  const [paymentMode, setPaymentMode] = useState<"CASH" | "UPI">("CASH");
  const [amountRupees, setAmountRupees] = useState("");
  const [description, setDescription] = useState("");
  const [isSavingExpense, setIsSavingExpense] = useState(false);

  // Direct Cash Drawer Adjustment form
  const [adjustRupees, setAdjustRupees] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [isAdjusting, setIsAdjusting] = useState(false);

  // EOD Reconcile form
  const [actualCashRupees, setActualCashRupees] = useState("");
  const [notes, setNotes] = useState("");
  const [isReconciling, setIsReconciling] = useState(false);
  const hasPrefilledActualCashRef = useRef(false);

  // Galla Rules / Auto-Reset & Threshold Settings
  const [resetMode, setResetMode] = useState<GallaResetMode>("ZERO");
  const [customResetRupees, setCustomResetRupees] = useState("0");
  const [minThresholdRupees, setMinThresholdRupees] = useState("0");
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  const [voidOpen, setVoidOpen] = useState(false);

  const loadGallaData = useCallback(
    async (dateParam?: string) => {
      if (!isAuthenticated || !shopId) return;
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const targetQueryDate = dateParam || selectedDateRef.current || undefined;
        const [histRes, expensesRes, recentRes] = await Promise.all([
          fetchGallaHistory(targetQueryDate),
          fetchExpenses(targetQueryDate),
          fetchRecentInvoices({ limit: 25 })
        ]);
        setHistoryData(histRes);
        setRegister(histRes.todayRegister);
        if (!selectedDateRef.current) {
          selectedDateRef.current = histRes.selectedDate;
          setSelectedDate(histRes.selectedDate);
        }
        setExpenseData(expensesRes);
        setResetMode(histRes.settings.resetMode);
        setCustomResetRupees(formatPaiseAsRupees(histRes.settings.customResetPaise));
        setMinThresholdRupees(formatPaiseAsRupees(histRes.settings.minThresholdPaise));

        setRecentInvoices(
          recentRes.invoices
            .filter((inv) => inv.status !== "VOIDED")
            .map((inv) => ({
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
            }))
        );

        if (!hasPrefilledActualCashRef.current) {
          hasPrefilledActualCashRef.current = true;
          const base =
            histRes.todayRegister.actualCashPaise ?? histRes.todayRegister.expectedCashPaise;
          setActualCashRupees(formatPaiseAsRupees(Math.max(0, base)));
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load Galla records from DB.");
      } finally {
        setIsLoading(false);
      }
    },
    [isAuthenticated, shopId]
  );

  useEffect(() => {
    void loadGallaData();
  }, [loadGallaData]);

  const handleAddExpense = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    const parsedVal = Number(amountRupees);
    if (!Number.isFinite(parsedVal) || parsedVal <= 0) {
      setErrorMsg("Enter a numeric amount greater than 0.");
      return;
    }
    const trimmedDesc = description.trim();
    if (!trimmedDesc) {
      setErrorMsg("Enter a description.");
      return;
    }
    if (!shopId) return;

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
      await createExpense(req);
      setAmountRupees("");
      setDescription("");
      setNotice(`Saved ₹${formatPaiseAsRupees(amountPaise)} (${category}).`);
      await loadGallaData();
      await onDataChanged?.();
    } catch (err) {
      if (err instanceof ApiError || !isOfflineNetworkError(err)) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to save expense.");
      } else {
        await enqueueNonSaleMutation({
          shopId,
          idempotencyKey,
          kind: "CREATE_EXPENSE",
          endpoint: "/api/v1/expenses",
          method: "POST",
          label: `${category}: ₹${formatPaiseAsRupees(amountPaise)}`,
          payload: req as unknown as Record<string, unknown>
        });
        setAmountRupees("");
        setDescription("");
        setNotice("Network offline — expense queued for sync.");
      }
    } finally {
      setIsSavingExpense(false);
    }
  };

  const handleAdjustGalla = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    const val = Number(adjustRupees);
    if (!Number.isFinite(val) || val === 0) {
      setErrorMsg("Enter a non-zero numeric adjustment (e.g. 500 or -200).");
      return;
    }
    if (adjustReason.trim().length < 2) {
      setErrorMsg("Enter an adjustment reason.");
      return;
    }
    setIsAdjusting(true);
    try {
      await adjustGalla({
        amountPaise: Math.round(val * 100),
        reason: adjustReason.trim()
      });
      setAdjustRupees("");
      setAdjustReason("");
      setNotice("Drawer float adjusted in DB.");
      await loadGallaData();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to adjust drawer.");
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    const customNum = Number(customResetRupees || "0");
    const threshNum = Number(minThresholdRupees || "0");
    if (!Number.isFinite(customNum) || customNum < 0 || !Number.isFinite(threshNum) || threshNum < 0) {
      setErrorMsg("Custom reset and minimum threshold must be non-negative numbers.");
      return;
    }
    setIsSavingSettings(true);
    try {
      await updateGallaSettings({
        resetMode,
        customResetPaise: rupeesToPaise(customNum),
        minThresholdPaise: rupeesToPaise(threshNum)
      });
      setNotice("Daily Galla reset & threshold settings saved.");
      await loadGallaData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save Galla settings.");
    } finally {
      setIsSavingSettings(false);
    }
  };

  const liveVariancePaise = useMemo(() => {
    const val = Number(actualCashRupees);
    if (!register || !Number.isFinite(val) || actualCashRupees.trim() === "") return null;
    return rupeesToPaise(val) - register.expectedCashPaise;
  }, [actualCashRupees, register]);

  const handleReconcileEod = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    const parsedActual = Number(actualCashRupees);
    if (!Number.isFinite(parsedActual) || parsedActual < 0) {
      setErrorMsg("Enter a valid non-negative cash count.");
      return;
    }
    setIsReconciling(true);
    try {
      const closed = await reconcileEod({
        ...(register?.businessDate ? { businessDate: register.businessDate } : {}),
        actualCashPaise: rupeesToPaise(parsedActual),
        ...(notes.trim() ? { notes: notes.trim() } : {})
      });
      setRegister(closed);
      setNotice(`Day ${closed.businessDate} closed successfully.`);
      await loadGallaData();
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to close register.");
    } finally {
      setIsReconciling(false);
    }
  };

  const viewedRegister = historyData?.selectedRegister ?? register;
  const isZeroColdStart =
    register &&
    register.openingFloatPaise === 0 &&
    register.expectedCashPaise === 0 &&
    register.upiTotalPaise === 0 &&
    (expenseData?.expenses.length ?? 0) === 0;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-stone-950">
              <Wallet className="h-6 w-6 text-emerald-700" aria-hidden="true" />
              {labels.galla.title}
            </h1>
            <p className="mt-1 text-sm text-stone-600">{labels.galla.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadGallaData()}
              disabled={isLoading}
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
              {labels.common.refresh}
            </Button>
            <Button type="button" variant="destructive" onClick={() => setVoidOpen(true)}>
              <RotateCcw className="h-4 w-4" />
              {labels.galla.voidInvoiceBtn}
            </Button>
          </div>
        </div>

        {register?.isBelowThreshold ? (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-bold text-red-900"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 text-red-700" />
            <span>
              {ent.gallaExtra.lowThresholdWarning}: ₹{formatPaiseAsRupees(register.expectedCashPaise)}{" "}
              &lt; ₹{formatPaiseAsRupees(register.minThresholdPaise ?? 0)}
            </span>
          </div>
        ) : null}

        {isZeroColdStart ? (
          <p className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs font-semibold text-stone-700">
            {ent.gallaExtra.emptyGallaColdStart}
          </p>
        ) : null}

        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-4">
            <p className="text-xs font-semibold uppercase text-stone-500">
              {labels.galla.openingFloat}
            </p>
            <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
              ₹{formatPaiseAsRupees(register?.openingFloatPaise ?? 0)}
            </p>
          </div>
          <div
            className={`rounded-xl border p-4 ${
              register?.isBelowThreshold
                ? "border-red-300 bg-red-50"
                : "border-emerald-300 bg-emerald-50"
            }`}
          >
            <p className="text-xs font-semibold uppercase text-emerald-900">
              {labels.galla.expectedCash}
            </p>
            <p className="vk-mono-num mt-1 text-2xl font-extrabold text-emerald-950">
              ₹{formatPaiseAsRupees(register?.expectedCashPaise ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-4">
            <p className="text-xs font-semibold uppercase text-stone-500">
              {labels.galla.upiTotal}
            </p>
            <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
              ₹{formatPaiseAsRupees(register?.upiTotalPaise ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-4">
            <p className="text-xs font-semibold uppercase text-stone-500">
              {register?.businessDate ?? ""}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-lg font-extrabold text-stone-900">
              <Lock className="h-4 w-4 text-emerald-700" />
              {register?.status === "CLOSED" ? labels.galla.statusClosed : labels.galla.statusOpen}
            </p>
          </div>
        </div>
      </section>

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* Direct Cash Entry & EOD Reconcile */}
      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={(e) => void handleAddExpense(e)}
          className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
        >
          <h2 className="text-lg font-bold text-stone-950">{labels.galla.addExpenseTitle}</h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setCategory("CASH_EXPENSE")}
              className={`min-h-[44px] rounded-xl border px-3 text-sm font-semibold ${
                category === "CASH_EXPENSE"
                  ? "border-stone-900 bg-stone-900 text-white"
                  : "border-stone-300 bg-white text-stone-800"
              }`}
            >
              {labels.galla.shopExpenseBtn}
            </button>
            <button
              type="button"
              onClick={() => setCategory("OWNER_DRAW")}
              className={`min-h-[44px] rounded-xl border px-3 text-sm font-semibold ${
                category === "OWNER_DRAW"
                  ? "border-stone-900 bg-stone-900 text-white"
                  : "border-stone-300 bg-white text-stone-800"
              }`}
            >
              {labels.galla.ownerDrawBtn}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-semibold uppercase text-stone-600">
                {ent.gallaExtra.enterAmountRupees}
              </span>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                placeholder="250.00"
                className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-semibold uppercase text-stone-600">Mode</span>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as "CASH" | "UPI")}
                className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
              >
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">
              {labels.common.description}
            </span>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={labels.galla.descPlaceholder}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm"
            />
          </label>

          <Button type="submit" disabled={isSavingExpense} className="min-h-[44px] w-full">
            <Plus className="h-4 w-4" />
            {isSavingExpense ? labels.common.saving : labels.galla.saveExpense}
          </Button>
        </form>

        <div className="space-y-5">
          {/* Direct Cash Drawer Float Adjustment */}
          <form
            onSubmit={(e) => void handleAdjustGalla(e)}
            className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
          >
            <h2 className="text-lg font-bold text-stone-950">{ent.gallaExtra.adjustDrawerTitle}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="number"
                required
                step="0.01"
                value={adjustRupees}
                onChange={(e) => setAdjustRupees(e.target.value)}
                placeholder={ent.gallaExtra.adjustDeltaPlaceholder}
                className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm font-bold"
              />
              <input
                type="text"
                required
                minLength={2}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder={ent.gallaExtra.adjustReasonPlaceholder}
                className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm"
              />
            </div>
            <Button type="submit" variant="outline" disabled={isAdjusting} className="min-h-[42px]">
              {ent.gallaExtra.applyAdjustmentBtn}
            </Button>
          </form>

          {/* EOD Close Register */}
          <form
            onSubmit={(e) => void handleReconcileEod(e)}
            className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
          >
            <h2 className="text-lg font-bold text-stone-950">{labels.galla.eodTitle}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">
                  {labels.galla.actualCashLabel}
                </span>
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  disabled={register?.status === "CLOSED"}
                  value={actualCashRupees}
                  onChange={(e) => setActualCashRupees(e.target.value)}
                  className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase text-stone-600">
                  {labels.common.closingNotesOptional}
                </span>
                <input
                  type="text"
                  disabled={register?.status === "CLOSED"}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={labels.galla.notesPlaceholder}
                  className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm"
                />
              </label>
            </div>
            {liveVariancePaise !== null ? (
              <p className="vk-mono-num text-xs font-semibold text-stone-700">
                {labels.galla.liveVariance}: ₹{formatPaiseAsRupees(Math.abs(liveVariancePaise))}{" "}
                ({liveVariancePaise === 0 ? labels.galla.exactMatch : liveVariancePaise > 0 ? labels.galla.excess : labels.galla.shortage})
              </p>
            ) : null}
            <Button
              type="submit"
              disabled={isReconciling || register?.status === "CLOSED"}
              className="min-h-[44px] w-full"
            >
              <ShieldCheck className="h-4 w-4" />
              {isReconciling
                ? labels.galla.reconciling
                : register?.status === "CLOSED"
                  ? labels.galla.statusClosed
                  : labels.galla.closeDayBtn}
            </Button>
          </form>
        </div>
      </div>

      {/* Galla Reset & Threshold Settings */}
      <form
        onSubmit={(e) => void handleSaveSettings(e)}
        className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
      >
        <div className="flex items-center gap-2">
          <Settings className="h-5 w-5 text-emerald-700" />
          <h2 className="text-lg font-bold text-stone-950">{ent.gallaExtra.settingsTitle}</h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">
              {ent.gallaExtra.resetModeLabel}
            </span>
            <select
              value={resetMode}
              onChange={(e) => setResetMode(e.target.value as GallaResetMode)}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
            >
              <option value="ZERO">{ent.gallaExtra.resetModes.ZERO}</option>
              <option value="CUSTOM">{ent.gallaExtra.resetModes.CUSTOM}</option>
              <option value="CARRY_FORWARD">{ent.gallaExtra.resetModes.CARRY_FORWARD}</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">
              {ent.gallaExtra.customResetLabel}
            </span>
            <input
              type="number"
              min="0"
              step="0.01"
              disabled={resetMode !== "CUSTOM"}
              value={customResetRupees}
              onChange={(e) => setCustomResetRupees(e.target.value)}
              className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold disabled:bg-stone-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">
              {ent.gallaExtra.minThresholdLabel}
            </span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={minThresholdRupees}
              onChange={(e) => setMinThresholdRupees(e.target.value)}
              className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 px-3 text-sm font-bold"
            />
          </label>
        </div>

        <Button type="submit" variant="outline" disabled={isSavingSettings}>
          {ent.gallaExtra.saveSettingsBtn}
        </Button>
      </form>

      {/* Date-Wise History & Audit Events */}
      <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-emerald-700" />
            <h2 className="text-lg font-bold text-stone-950">{ent.gallaExtra.historyTitle}</h2>
          </div>

          <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-stone-700">
            <Calendar className="h-4 w-4 text-stone-500" />
            <span>{ent.gallaExtra.selectDateLabel}</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                selectedDateRef.current = e.target.value;
                setSelectedDate(e.target.value);
                void loadGallaData(e.target.value);
              }}
              className="min-h-[40px] rounded-xl border border-stone-300 px-3 text-sm font-semibold"
            />
          </label>
        </div>

        {viewedRegister ? (
          <div className="grid gap-3 rounded-xl border border-stone-200 bg-[#FAF9F6] p-4 sm:grid-cols-4">
            <div>
              <p className="text-xs text-stone-500">{viewedRegister.businessDate}</p>
              <p className="text-sm font-bold text-stone-900">{viewedRegister.status}</p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{labels.galla.openingFloat}</p>
              <p className="vk-mono-num text-sm font-bold">
                ₹{formatPaiseAsRupees(viewedRegister.openingFloatPaise)}
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{labels.galla.expectedCash}</p>
              <p className="vk-mono-num text-sm font-bold">
                ₹{formatPaiseAsRupees(viewedRegister.expectedCashPaise)}
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{labels.galla.upiTotal}</p>
              <p className="vk-mono-num text-sm font-bold">
                ₹{formatPaiseAsRupees(viewedRegister.upiTotalPaise)}
              </p>
            </div>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-stone-300 px-4 py-4 text-sm text-stone-500">
            {ent.gallaExtra.noRecordForDate}
          </p>
        )}

        {/* Historical Daily Registers & Expenses for Selected Date */}
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
              <Receipt className="h-4 w-4 text-stone-500" />
              {labels.galla.todayExpenses} ({selectedDate})
            </h3>
            {expenseData && expenseData.expenses.length > 0 ? (
              <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
                {expenseData.expenses.map((ex) => (
                  <div key={ex.id} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                    <div>
                      <p className="font-semibold text-stone-900">{ex.description}</p>
                      <p className="text-xs text-stone-500">
                        {ex.category} · {ex.paymentMode}
                      </p>
                    </div>
                    <span className="vk-mono-num font-bold text-stone-950">
                      ₹{formatPaiseAsRupees(ex.amountPaise)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-stone-500">{labels.galla.noExpensesMsg}</p>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-stone-900">{ent.gallaExtra.eventLogTitle}</h3>
            {historyData && historyData.events.length > 0 ? (
              <div className="max-h-64 divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">
                {historyData.events.map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between px-3.5 py-2 text-xs">
                    <div>
                      <p className="font-bold text-stone-900">
                        {ev.eventType} · {ev.businessDate}
                      </p>
                      <p className="text-stone-500">{ev.note ?? ""}</p>
                    </div>
                    <div className="vk-mono-num text-right font-semibold">
                      <p>{ev.amountDeltaPaise >= 0 ? "+" : ""}₹{formatPaiseAsRupees(ev.amountDeltaPaise)}</p>
                      <p className="text-[11px] text-stone-500">₹{formatPaiseAsRupees(ev.balanceAfterPaise)}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <VoidInvoiceDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        locale={locale}
        recentInvoices={recentInvoices}
        isAuthenticated={isAuthenticated}
        isOnline={isOnline}
        onVoided={async () => {
          await loadGallaData();
          await onDataChanged?.();
        }}
        {...(shopId ? { shopId } : {})}
      />
    </div>
  );
}
