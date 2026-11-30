"use client";

import {
  formatPaiseAsRupees,
  type VoidInvoiceRequest,
  type VoidInvoiceResponse
} from "@voicekhata/shared";
import { AlertTriangle, CheckCircle2, RotateCcw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import { ApiError, isOfflineNetworkError, voidInvoice } from "../../lib/api-client";
import { enqueueNonSaleMutation } from "../../lib/store-cache-db";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";

export interface VoidableInvoiceInfo {
  id: string;
  billNumber?: string;
  totalPaise?: number;
  items?: Array<{
    id: string;
    productNameSnapshot: string;
    unitLabelSnapshot: string;
    qtyBase: number;
    qtyReturnedBase: number;
  }>;
}

interface VoidInvoiceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale?: AppLocale;
  initialInvoice?: VoidableInvoiceInfo | null;
  recentInvoices?: VoidableInvoiceInfo[];
  shopId?: string;
  isAuthenticated: boolean;
  isOnline: boolean;
  onVoided?: (res: VoidInvoiceResponse | null) => void | Promise<void>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function VoidInvoiceDialog({
  open,
  onOpenChange,
  locale = "en",
  initialInvoice,
  recentInvoices = [],
  shopId,
  isAuthenticated,
  isOnline,
  onVoided
}: VoidInvoiceDialogProps) {
  const ent = getEnterpriseLabels(locale);
  const feat = getFeatureLabels(locale);
  const [invoiceId, setInvoiceId] = useState(initialInvoice?.id ?? "");
  const [reason, setReason] = useState("");
  const [partialMode, setPartialMode] = useState(false);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, string>>({});
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultSummary, setResultSummary] = useState<VoidInvoiceResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    setInvoiceId(initialInvoice?.id ?? "");
    setReason("");
    setPartialMode(false);
    setReturnQtyMap({});
    setErrorMsg(null);
    setResultSummary(null);
    setIdempotencyKey(
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `void-${Date.now()}`
    );
  }, [initialInvoice, open]);

  const activeInvoice =
    initialInvoice?.id === invoiceId
      ? initialInvoice
      : recentInvoices.find((r) => r.id === invoiceId) ?? null;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedId = invoiceId.trim();
    if (!UUID_REGEX.test(trimmedId)) {
      setErrorMsg("Enter a valid Invoice UUID.");
      return;
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 2) {
      setErrorMsg("Enter a reason (at least 2 characters).");
      return;
    }

    let returnItems: VoidInvoiceRequest["returnItems"] = undefined;
    if (partialMode && activeInvoice?.items && activeInvoice.items.length > 0) {
      const collected: NonNullable<VoidInvoiceRequest["returnItems"]> = [];
      for (const item of activeInvoice.items) {
        const raw = returnQtyMap[item.id]?.trim();
        if (!raw) continue;
        const qty = Number(raw);
        const maxReturnable = Math.max(0, item.qtyBase - item.qtyReturnedBase);
        if (!Number.isInteger(qty) || qty <= 0 || qty > maxReturnable) {
          setErrorMsg(`${item.productNameSnapshot}: 1 - ${maxReturnable}`);
          return;
        }
        collected.push({ invoiceItemId: item.id, qtyReturnBase: qty });
      }
      if (collected.length === 0) {
        setErrorMsg("Specify at least one item quantity.");
        return;
      }
      returnItems = collected;
    }

    const body: VoidInvoiceRequest = {
      idempotencyKey,
      reason: trimmedReason.slice(0, 240),
      ...(returnItems ? { returnItems } : {})
    };

    if (!isAuthenticated || !shopId) {
      setErrorMsg(ent.auth.protectedBody);
      return;
    }

    setIsSubmitting(true);
    try {
      if (isOnline) {
        try {
          const res = await voidInvoice(trimmedId, body);
          setResultSummary(res);
          await onVoided?.(res);
          return;
        } catch (err) {
          if (err instanceof ApiError || !isOfflineNetworkError(err)) {
            setErrorMsg(err instanceof Error ? err.message : "Void request failed.");
            return;
          }
        }
      }

      await enqueueNonSaleMutation({
        shopId,
        idempotencyKey,
        kind: "VOID_INVOICE",
        endpoint: `/api/v1/invoices/${encodeURIComponent(trimmedId)}/void`,
        method: "POST",
        label: `Void Invoice ${activeInvoice?.billNumber ?? trimmedId.slice(0, 8)}`,
        payload: body as unknown as Record<string, unknown>
      });
      await onVoided?.(null);
      onOpenChange(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogTitle className="text-xl font-bold text-slate-900">
          {ent.voidDialog.title}
        </DialogTitle>
        <DialogDescription className="mt-1 text-sm text-slate-600">
          {ent.voidDialog.subtitle}
        </DialogDescription>

        {resultSummary ? (
          <div className="mt-4 space-y-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-900">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <span>{ent.voidDialog.successToast} ({resultSummary.status})</span>
            </div>
            <div className="space-y-1 text-sm tabular-nums">
              <p>Cash: ₹{formatPaiseAsRupees(resultSummary.refundCashPaise)}</p>
              <p>UPI: ₹{formatPaiseAsRupees(resultSummary.refundUpiPaise)}</p>
              <p>{feat.common.remainingUdhaar}: ₹{formatPaiseAsRupees(resultSummary.creditReversedPaise)}</p>
            </div>
            <Button
              type="button"
              onClick={() => onOpenChange(false)}
              className="min-h-[44px] w-full text-sm"
            >
              {feat.common.close}
            </Button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
            {errorMsg ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            ) : null}

            {!initialInvoice && recentInvoices.length > 0 ? (
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-800">
                  {ent.voidDialog.title}
                </span>
                <select
                  value={invoiceId}
                  onChange={(e) => setInvoiceId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="">-- Select --</option>
                  {recentInvoices.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.billNumber ?? inv.id.slice(0, 8)}
                      {inv.totalPaise !== undefined
                        ? ` · ₹${formatPaiseAsRupees(inv.totalPaise)}`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-800">UUID</span>
              <input
                type="text"
                required
                readOnly={Boolean(initialInvoice)}
                value={invoiceId}
                onChange={(e) => setInvoiceId(e.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 read-only:bg-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            {activeInvoice?.items && activeInvoice.items.length > 0 ? (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={partialMode}
                    onChange={(e) => setPartialMode(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>{ent.voidDialog.partialToggle}</span>
                </label>

                {partialMode ? (
                  <div className="space-y-2 pt-1">
                    {activeInvoice.items.map((item) => {
                      const remaining = Math.max(0, item.qtyBase - item.qtyReturnedBase);
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
                        >
                          <div className="text-sm">
                            <p className="font-semibold text-slate-900">
                              {item.productNameSnapshot}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {remaining} {item.unitLabelSnapshot}
                            </p>
                          </div>
                          <input
                            type="number"
                            min={0}
                            max={remaining}
                            step={1}
                            disabled={remaining === 0}
                            value={returnQtyMap[item.id] ?? ""}
                            onChange={(e) =>
                              setReturnQtyMap((prev) => ({
                                ...prev,
                                [item.id]: e.target.value
                              }))
                            }
                            placeholder="0"
                            className="min-h-[40px] w-24 rounded-lg border border-slate-300 px-2.5 text-sm font-semibold text-slate-900 tabular-nums"
                          />
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-800">{ent.voidDialog.reasonLabel}</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={240}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={ent.voidDialog.reasonPlaceholder}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            <Button
              type="submit"
              variant="destructive"
              disabled={isSubmitting}
              className="min-h-[46px] w-full text-sm"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {isSubmitting ? ent.voidDialog.voidingBtn : ent.voidDialog.confirmVoidBtn}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
