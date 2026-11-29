"use client";

import {
  formatPaiseAsRupees,
  type CommitTransactionResponse,
  type StorePreset
} from "@voicekhata/shared";
import { AlertTriangle, CheckCircle2, CloudUpload, Database } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, commitTransaction } from "../../lib/api-client";
import { buildGeneratedBill } from "../../lib/bill";
import { offlineCounterDb, type OfflinePendingDraft } from "../../lib/offline-db";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import type { CounterActiveCartBridge } from "../playground/counter-bench.types";
import { buildCommitRequestFromDraft } from "../sync/sync-engine";
import { ExpenseConfirmCard } from "./expense-confirm-card";

interface CommitActionBarProps {
  bridge: CounterActiveCartBridge;
  locale: AppLocale;
  preset: StorePreset;
  shopId?: string;
  isAuthenticated: boolean;
  isOnline: boolean;
  onCommitted?: (res: CommitTransactionResponse) => void | Promise<void>;
  onOfflineQueued?: () => void | Promise<void>;
  onNonSaleSaved?: () => void | Promise<void>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function CommitActionBar({
  bridge,
  locale,
  preset,
  shopId,
  isAuthenticated,
  isOnline,
  onCommitted,
  onOfflineQueued,
  onNonSaleSaved
}: CommitActionBarProps) {
  const labels = getFeatureLabels(locale);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const keyMapRef = useRef<Map<string, { signature: string; key: string }>>(new Map());

  const parsed = bridge.parsed;
  if (!parsed) {
    return null;
  }

  const draft = parsed.draft;
  if (draft.intent === "EXPENSE") {
    return null;
  }

  if (
    draft.intent === "PURCHASE" ||
    (draft.intent === "CORRECTION" && draft.underlyingIntent === "PURCHASE")
  ) {
    return (
      <ExpenseConfirmCard
        bridge={bridge}
        locale={locale}
        isAuthenticated={isAuthenticated}
        isOnline={isOnline}
        {...(shopId ? { shopId } : {})}
        {...(onNonSaleSaved ? { onSaved: onNonSaleSaved } : {})}
        {...(onOfflineQueued ? { onOfflineQueued } : {})}
      />
    );
  }

  if (draft.intent === "QUERY") {
    return (
      <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
        {labels.counter.routeExpenseNotice}
      </div>
    );
  }

  const resolvedCustomer =
    bridge.selectedCustomer ??
    (parsed.candidateCustomers.length === 1 ? (parsed.candidateCustomers[0] ?? null) : null);

  const hasAmbiguity = draft.ambiguousFields.length > 0;
  const missingCustomerForUdhaar =
    draft.paymentSplit.udhaarPaise > 0 &&
    !resolvedCustomer?.customerId &&
    !draft.customerId;
  const isPayment = draft.intent === "PAYMENT";
  const hasEmptyContent = isPayment
    ? draft.paymentSplit.cashPaise + draft.paymentSplit.upiPaise <= 0
    : draft.items.length === 0 && parsed.subtotalPaise === 0;

  const getStableIdempotencyKey = (): string => {
    const signature = JSON.stringify({
      intent: draft.intent,
      items: draft.items.map((i) => [i.skuId, i.quantityBase, i.lineTotalPaise]),
      paymentSplit: draft.paymentSplit,
      customerId: resolvedCustomer?.customerId ?? draft.customerId ?? null
    });
    const existing = keyMapRef.current.get(bridge.activeCartId);
    if (existing && existing.signature === signature) {
      return existing.key;
    }
    const nextKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `tx-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    keyMapRef.current.set(bridge.activeCartId, { signature, key: nextKey });
    return nextKey;
  };

  const queueDraftLocally = async (idempotencyKey: string) => {
    const bill = buildGeneratedBill({
      preset,
      dueDateIso: bridge.dueDateIso,
      ...(resolvedCustomer
        ? {
            customerName: resolvedCustomer.displayName,
            previousBalancePaise: resolvedCustomer.previousBalancePaise
          }
        : {}),
      subtotalPaise: parsed.subtotalPaise,
      taxPaise: parsed.taxPaise,
      englishSummary: parsed.englishSummary,
      draft
    });

    const candidateUuid = resolvedCustomer?.customerId ?? draft.customerId;
    const record: OfflinePendingDraft = {
      idempotencyKey,
      rawTranscript: bridge.transcript || bill.englishSummary,
      createdAt: bill.issuedAtIso,
      synced: 0,
      syncStatus: "pending",
      attemptCount: 0,
      preset,
      previousBalancePaise: bill.previousBalancePaise,
      subtotalPaise: bill.currentBillPaise,
      taxPaise: bill.taxPaise,
      dueDateIso: bill.dueDateIso,
      billNumber: bill.billNumber,
      englishSummary: bill.englishSummary,
      draft,
      ...(shopId ? { shopId } : {}),
      ...(bill.customerName ? { customerName: bill.customerName } : {}),
      ...(candidateUuid && UUID_REGEX.test(candidateUuid)
        ? { resolvedCustomerId: candidateUuid }
        : {})
    };

    await offlineCounterDb.pendingDrafts.add(record);
    keyMapRef.current.delete(bridge.activeCartId);
    await onOfflineQueued?.();
    bridge.markCommittedAndReset(
      `Queued ${bill.billNumber} offline (₹${formatPaiseAsRupees(parsed.subtotalPaise)}).`
    );
  };

  const handleCommit = async () => {
    setErrorMsg(null);
    if (hasAmbiguity) {
      setErrorMsg(labels.counter.resolveAmbiguityFirst);
      return;
    }
    if (missingCustomerForUdhaar) {
      setErrorMsg(labels.counter.selectCustomerForUdhaar);
      return;
    }
    if (hasEmptyContent) {
      setErrorMsg("Add at least one item or payment amount before committing.");
      return;
    }

    const idempotencyKey = getStableIdempotencyKey();
    setIsSubmitting(true);
    try {
      if (isAuthenticated && isOnline) {
        const resolvedUuid =
          resolvedCustomer?.customerId && UUID_REGEX.test(resolvedCustomer.customerId)
            ? resolvedCustomer.customerId
            : undefined;
        const req = buildCommitRequestFromDraft({
          idempotencyKey,
          draft,
          dueDateIso: bridge.dueDateIso,
          source: "VOICE",
          clientCreatedAt: new Date().toISOString(),
          ...(resolvedUuid ? { resolvedCustomerId: resolvedUuid } : {})
        });

        try {
          const res = await commitTransaction(req);
          keyMapRef.current.delete(bridge.activeCartId);
          await onCommitted?.(res);
          bridge.markCommittedAndReset(
            `${res.billNumber ?? "Transaction"} committed (₹${formatPaiseAsRupees(res.totalPaise)}).`
          );
          return;
        } catch (err) {
          if (err instanceof ApiError && (err.status === 400 || err.status === 401 || err.status === 409 || err.status === 422)) {
            setErrorMsg(err.message);
            return;
          }
          // Transient network/5xx error: safely queue into Dexie with the exact same idempotencyKey
          await queueDraftLocally(idempotencyKey);
          return;
        }
      }

      await queueDraftLocally(idempotencyKey);
    } finally {
      setIsSubmitting(false);
    }
  };

  const buttonLabel = isSubmitting
    ? labels.counter.committing
    : isAuthenticated && isOnline
      ? isPayment
        ? labels.counter.commitPayment
        : labels.counter.commitSale
      : isAuthenticated
        ? labels.counter.queueOffline
        : labels.counter.saveSandbox;

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={isSubmitting || hasAmbiguity || missingCustomerForUdhaar || hasEmptyContent}
          onClick={() => void handleCommit()}
          className="min-h-[48px] px-5 text-base"
        >
          {isAuthenticated && isOnline ? (
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          ) : isAuthenticated ? (
            <CloudUpload className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Database className="h-5 w-5" aria-hidden="true" />
          )}
          {buttonLabel}
        </Button>

        {hasAmbiguity ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {labels.counter.resolveAmbiguityFirst}
          </span>
        ) : missingCustomerForUdhaar ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {labels.counter.selectCustomerForUdhaar}
          </span>
        ) : null}
      </div>

      {errorMsg ? (
        <p
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm font-medium text-red-800"
        >
          {errorMsg}
        </p>
      ) : null}
    </div>
  );
}
