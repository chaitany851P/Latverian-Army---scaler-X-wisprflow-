"use client";

import {
  formatPaiseAsRupees,
  rupeesToPaise,
  type CreateExpenseRequest,
  type CreatePurchaseRequest
} from "@voicekhata/shared";
import { CheckCircle2, PackagePlus, Receipt, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, createExpense, createPurchase } from "../../lib/api-client";
import { offlineCounterDb } from "../../lib/offline-db";
import { enqueueNonSaleMutation, loadCachedProducts } from "../../lib/store-cache-db";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import type { CounterActiveCartBridge } from "../playground/counter-bench.types";
import { buildPurchaseRequestFromDraft } from "../sync/sync-engine";

interface ExpenseConfirmCardProps {
  bridge: CounterActiveCartBridge;
  locale: AppLocale;
  shopId?: string;
  isAuthenticated: boolean;
  isOnline: boolean;
  onSaved?: () => void | Promise<void>;
  onOfflineQueued?: () => void | Promise<void>;
}

export function ExpenseConfirmCard({
  bridge,
  locale,
  shopId,
  isAuthenticated,
  isOnline,
  onSaved,
  onOfflineQueued
}: ExpenseConfirmCardProps) {
  const labels = getFeatureLabels(locale);
  const parsed = bridge.parsed;
  const draft = parsed?.draft;

  const initialExpensePaise = parsed
    ? Math.max(
        0,
        parsed.subtotalPaise ||
          (draft ? draft.paymentSplit.cashPaise + draft.paymentSplit.upiPaise : 0)
      )
    : 0;

  const [category, setCategory] = useState<"CASH_EXPENSE" | "OWNER_DRAW">(
    draft?.expenseCategory ?? "CASH_EXPENSE"
  );
  const [paymentMode, setPaymentMode] = useState<"CASH" | "UPI">(
    draft && draft.paymentSplit.upiPaise > draft.paymentSplit.cashPaise ? "UPI" : "CASH"
  );
  const [amountRupees, setAmountRupees] = useState<string>(
    formatPaiseAsRupees(initialExpensePaise)
  );
  const [description, setDescription] = useState<string>(
    (parsed?.englishSummary || draft?.rawTranscript || "").slice(0, 240)
  );
  const [supplierName, setSupplierName] = useState<string>(draft?.customerName ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const keyRef = useRef<{ cartId: string; transcript: string; key: string } | null>(null);

  useEffect(() => {
    if (!parsed || !draft) return;
    const nextAmt = Math.max(
      0,
      parsed.subtotalPaise || draft.paymentSplit.cashPaise + draft.paymentSplit.upiPaise
    );
    setCategory(draft.expenseCategory ?? "CASH_EXPENSE");
    setPaymentMode(
      draft.paymentSplit.upiPaise > draft.paymentSplit.cashPaise ? "UPI" : "CASH"
    );
    setAmountRupees(formatPaiseAsRupees(nextAmt));
    setDescription((parsed.englishSummary || draft.rawTranscript || "").slice(0, 240));
    setSupplierName(draft.customerName ?? "");
    setErrorMsg(null);
  }, [bridge.activeCartId, draft, parsed]);

  const isPurchaseIntent =
    draft?.intent === "PURCHASE" ||
    (draft?.intent === "CORRECTION" && draft.underlyingIntent === "PURCHASE");

  if (!parsed || !draft || (draft.intent !== "EXPENSE" && !isPurchaseIntent)) {
    return null;
  }

  const getStableKey = (): string => {
    const sig = `${bridge.activeCartId}:${draft.intent}:${draft.rawTranscript}`;
    if (
      keyRef.current &&
      keyRef.current.cartId === bridge.activeCartId &&
      keyRef.current.transcript === sig
    ) {
      return keyRef.current.key;
    }
    const nextKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `galla-${Date.now()}`;
    keyRef.current = { cartId: bridge.activeCartId, transcript: sig, key: nextKey };
    return nextKey;
  };

  if (draft.intent === "EXPENSE") {
    const handleConfirmExpense = async () => {
      setErrorMsg(null);
      const val = Number(amountRupees);
      if (!Number.isFinite(val) || val <= 0) {
        setErrorMsg("Expense amount must be greater than ₹0.00.");
        return;
      }
      const trimmedDesc = description.trim();
      if (!trimmedDesc) {
        setErrorMsg("Enter a short expense description.");
        return;
      }

      const amountPaise = rupeesToPaise(val);
      const idempotencyKey = getStableKey();
      const payload: CreateExpenseRequest = {
        idempotencyKey,
        category,
        paymentMode,
        amountPaise,
        description: trimmedDesc.slice(0, 240),
        source: "VOICE",
        ...(draft.rawTranscript ? { rawTranscript: draft.rawTranscript } : {})
      };

      setIsSaving(true);
      try {
        if (isAuthenticated && shopId && isOnline) {
          try {
            await createExpense(payload);
            keyRef.current = null;
            await onSaved?.();
            bridge.markCommittedAndReset(
              `Saved ${category === "OWNER_DRAW" ? "Owner Draw" : "Expense"} ₹${formatPaiseAsRupees(amountPaise)} to Galla.`
            );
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

        if (isAuthenticated && shopId) {
          await enqueueNonSaleMutation({
            shopId,
            idempotencyKey,
            kind: "CREATE_EXPENSE",
            endpoint: "/api/v1/expenses",
            method: "POST",
            label: `${category === "OWNER_DRAW" ? "Owner Draw" : "Expense"}: ${trimmedDesc} (₹${formatPaiseAsRupees(amountPaise)})`,
            payload: { ...payload, source: "OFFLINE_SYNC" } as unknown as Record<string, unknown>
          });
        } else {
          await offlineCounterDb.pendingDrafts.add({
            idempotencyKey,
            rawTranscript: draft.rawTranscript || trimmedDesc,
            createdAt: new Date().toISOString(),
            synced: 0,
            syncStatus: "pending",
            attemptCount: 0,
            subtotalPaise: amountPaise,
            taxPaise: 0,
            englishSummary: trimmedDesc,
            draft: {
              ...draft,
              expenseCategory: category,
              paymentSplit: {
                cashPaise: paymentMode === "CASH" ? amountPaise : 0,
                upiPaise: paymentMode === "UPI" ? amountPaise : 0,
                udhaarPaise: 0
              }
            }
          });
        }

        keyRef.current = null;
        await onOfflineQueued?.();
        bridge.markCommittedAndReset(
          `Queued expense ₹${formatPaiseAsRupees(amountPaise)} offline.`
        );
      } finally {
        setIsSaving(false);
      }
    };

    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleConfirmExpense();
        }}
        className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/75 p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-amber-800" aria-hidden="true" />
            <h3 className="text-sm font-bold text-stone-950">
              {labels.counter.expenseCardTitle}
            </h3>
          </div>
          <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-950">
            GALLA
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(["CASH_EXPENSE", "OWNER_DRAW"] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`min-h-[40px] cursor-pointer rounded-xl border px-3 text-xs font-semibold transition-all active:scale-[0.985] ${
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
              className={`min-h-[40px] cursor-pointer rounded-xl border px-3 text-xs font-semibold transition-all active:scale-[0.985] ${
                paymentMode === mode
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-stone-700">
              {labels.common.amountRupees}
            </span>
            <input
              type="number"
              min={0.01}
              step="0.01"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
            />
          </label>
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-semibold text-stone-700">
              {labels.common.description}
            </span>
            <input
              type="text"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
            />
          </label>
        </div>

        {errorMsg ? (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
            {errorMsg}
          </p>
        ) : null}

        <Button
          type="submit"
          disabled={isSaving}
          className="min-h-[46px] w-full px-5 text-sm font-bold"
        >
          <Receipt className="h-4 w-4" aria-hidden="true" />
          {isSaving ? labels.common.saving : labels.counter.confirmExpenseBtn}
        </Button>
      </form>
    );
  }

  // PURCHASE Restock Card
  const handleConfirmPurchase = async () => {
    setErrorMsg(null);
    const idempotencyKey = getStableKey();
    const draftWithSupplier = supplierName.trim()
      ? { ...draft, customerName: supplierName.trim() }
      : draft;

    const val = Number(amountRupees);
    const overrideSubtotal = Number.isFinite(val) && val > 0 ? rupeesToPaise(val) : parsed.subtotalPaise;
    const cachedProducts = shopId ? await loadCachedProducts(shopId) : [];

    const purchaseReq: CreatePurchaseRequest | null = buildPurchaseRequestFromDraft({
      idempotencyKey,
      draft: draftWithSupplier,
      subtotalPaise: overrideSubtotal,
      cachedProducts,
      source: "VOICE"
    });

    if (!purchaseReq) {
      setErrorMsg("Enter a valid purchase cost or add items before logging restock.");
      return;
    }

    setIsSaving(true);
    try {
      if (isAuthenticated && shopId && isOnline) {
        try {
          await createPurchase(purchaseReq);
          keyRef.current = null;
          await onSaved?.();
          bridge.markCommittedAndReset("Purchase restock saved to Inventory & Ledger.");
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

      if (isAuthenticated && shopId) {
        await enqueueNonSaleMutation({
          shopId,
          idempotencyKey,
          kind: "CREATE_PURCHASE",
          endpoint: "/api/v1/inventory/purchase",
          method: "POST",
          label: `Purchase Restock (${purchaseReq.items.length} item${purchaseReq.items.length === 1 ? "" : "s"})`,
          payload: { ...purchaseReq, source: "OFFLINE_SYNC" } as unknown as Record<string, unknown>
        });
      } else {
        await offlineCounterDb.pendingDrafts.add({
          idempotencyKey,
          rawTranscript: draft.rawTranscript || "Purchase Restock",
          createdAt: new Date().toISOString(),
          synced: 0,
          syncStatus: "pending",
          attemptCount: 0,
          subtotalPaise: overrideSubtotal,
          taxPaise: 0,
          englishSummary: parsed.englishSummary,
          draft: draftWithSupplier
        });
      }

      keyRef.current = null;
      await onOfflineQueued?.();
      bridge.markCommittedAndReset("Purchase restock queued offline.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleConfirmPurchase();
      }}
      className="w-full space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PackagePlus className="h-4 w-4 text-emerald-800" aria-hidden="true" />
          <h3 className="text-sm font-bold text-stone-950">
            {labels.counter.purchaseCardTitle}
          </h3>
        </div>
        <span className="rounded-full bg-emerald-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-950">
          RESTOCK
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-stone-700">
            {labels.counter.supplierOptional}
          </span>
          <input
            type="text"
            maxLength={120}
            value={supplierName}
            onChange={(e) => setSupplierName(e.target.value)}
            placeholder="e.g. Patel Wholesale"
            className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
          />
        </label>
        {draft.items.length === 0 ? (
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-stone-700">
              {labels.counter.purchaseCostLabel}
            </span>
            <input
              type="number"
              min={0.01}
              step="0.01"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
            />
          </label>
        ) : (
          <div className="vk-mono-num flex flex-col justify-center rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-700">
            <span className="font-bold text-stone-950">
              {draft.items.length} {labels.counter.skusMatchedSuffix}
            </span>
            <span>
              {labels.counter.totalCostLabel}: ₹{formatPaiseAsRupees(parsed.subtotalPaise)}
            </span>
          </div>
        )}
      </div>

      {errorMsg ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
          {errorMsg}
        </p>
      ) : null}

      <Button
        type="submit"
        disabled={isSaving}
        className="min-h-[46px] w-full px-5 text-sm font-bold"
      >
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        {isSaving ? labels.common.saving : labels.counter.confirmPurchaseBtn}
      </Button>
    </form>
  );
}
