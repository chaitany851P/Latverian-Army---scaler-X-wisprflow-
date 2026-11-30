"use client";

import { formatPaiseAsRupees } from "@voicekhata/shared";
import { Check, CheckCircle2, Copy, Database, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import type { GeneratedBill } from "../../lib/bill";
import { generateUpiQrDataUrl } from "../../lib/upi-qr";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";

interface BillPreviewDialogProps {
  bill: GeneratedBill | null;
  onClose: () => void;
  onSaveOffline?: (bill: GeneratedBill) => Promise<void>;
  onCommitAndSave?: (bill: GeneratedBill) => Promise<void>;
  upiVpa?: string | null;
  shopName?: string;
  locale?: AppLocale;
}

export function BillPreviewDialog({
  bill,
  onClose,
  onSaveOffline,
  onCommitAndSave,
  upiVpa,
  shopName,
  locale = "hi"
}: BillPreviewDialogProps) {
  const labels = getFeatureLabels(locale);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!bill) {
      setQrUrl(null);
      return;
    }

    const qrAmountPaise =
      bill.upiPaidPaise > 0
        ? bill.upiPaidPaise
        : bill.netRemainingPaise > 0
          ? bill.netRemainingPaise
          : bill.currentBillPaise;

    if (qrAmountPaise <= 0 || !upiVpa?.trim()) {
      setQrUrl(null);
      return;
    }

    void generateUpiQrDataUrl({
      vpa: upiVpa.trim(),
      payeeName: shopName ?? "M.U.N.I.M.J.I. Store",
      amountRupees: formatPaiseAsRupees(qrAmountPaise),
      note: bill.billNumber
    }).then((url) => {
      if (!cancelled) {
        setQrUrl(url);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [bill, shopName, upiVpa]);

  if (!bill) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(bill.plainTextReceipt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog open={true} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-hidden p-0">
        <div className="bg-stone-950 px-6 py-4 text-white">
          <DialogTitle className="vk-mono-num text-base font-bold">
            {labels.counter.retailBillPrefix} · {bill.billNumber}
          </DialogTitle>
          <DialogDescription className="mt-0.5 text-xs text-stone-300">
            {bill.issuedAtLabel} · {labels.presets[bill.preset]}
          </DialogDescription>
        </div>

        <div className="max-h-[calc(90vh-5rem)] space-y-4 overflow-y-auto p-6 text-sm">
          <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-[#F7F6F2] px-3.5 py-2.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-stone-500">
              {labels.counter.customerLabel}
            </span>
            <span className="font-bold text-stone-950">{bill.customerName}</span>
          </div>

          <div className="overflow-hidden rounded-xl border border-stone-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF9F6] text-[11px] font-bold uppercase tracking-wider text-stone-500">
                <tr>
                  <th className="px-3 py-2.5">{labels.counter.itemCol}</th>
                  <th className="px-3 py-2.5">{labels.counter.qtyCol}</th>
                  <th className="px-3 py-2.5 text-right">{labels.counter.rateCol}</th>
                  <th className="px-3 py-2.5 text-right">{labels.counter.amountCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {bill.items.length > 0 ? (
                  bill.items.map((item) => (
                    <tr key={`${item.skuId}-${item.quantityBase}`}>
                      <td className="px-3 py-2 font-semibold text-stone-950">{item.canonicalName}</td>
                      <td className="vk-mono-num px-3 py-2 text-stone-600">
                        {item.quantityBase}{" "}
                        {item.unitLabel === "kg" || item.unitLabel === "g" ? "g" : item.unitLabel}
                      </td>
                      <td className="vk-mono-num px-3 py-2 text-right text-stone-600">
                        ₹{formatPaiseAsRupees(item.unitPricePaise)}
                      </td>
                      <td className="vk-mono-num px-3 py-2 text-right font-bold text-stone-950">
                        ₹{formatPaiseAsRupees(item.lineTotalPaise)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="px-3 py-3 text-stone-600">
                      {bill.englishSummary}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="vk-mono-num space-y-1.5 rounded-xl border border-stone-200 bg-[#F7F6F2] p-3.5 text-xs">
            <div className="flex justify-between">
              <span className="text-stone-600">{labels.counter.currentBillLabel}</span>
              <span className="font-semibold text-stone-950">
                ₹{formatPaiseAsRupees(bill.currentBillPaise)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">{labels.common.includedGst}</span>
              <span className="text-stone-600">₹{formatPaiseAsRupees(bill.taxPaise)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-600">{labels.counter.prevUdhaarLabel}</span>
              <span className="font-medium text-stone-800">
                ₹{formatPaiseAsRupees(bill.previousBalancePaise)}
              </span>
            </div>
            <div className="flex justify-between border-t border-stone-200 pt-2 text-sm font-extrabold text-stone-950">
              <span>{labels.counter.totalPayableLabel}</span>
              <span>₹{formatPaiseAsRupees(bill.totalPayablePaise)}</span>
            </div>
            <div className="flex justify-between text-emerald-700">
              <span>
                {labels.common.paidNow} (Cash ₹{formatPaiseAsRupees(bill.cashPaidPaise)} + UPI ₹
                {formatPaiseAsRupees(bill.upiPaidPaise)})
              </span>
              <span className="font-bold">₹{formatPaiseAsRupees(bill.paidNowPaise)}</span>
            </div>
            <div className="flex justify-between font-bold text-amber-700">
              <span>
                {labels.common.remainingUdhaar} {bill.netRemainingPaise > 0 ? `(${bill.dueDateLabel})` : ""}
              </span>
              <span>₹{formatPaiseAsRupees(bill.netRemainingPaise)}</span>
            </div>
            {bill.changeReturnPaise > 0 ? (
              <div className="flex justify-between font-bold text-emerald-700">
                <span>{labels.counter.changeCreditLabel}</span>
                <span>₹{formatPaiseAsRupees(bill.changeReturnPaise)}</span>
              </div>
            ) : null}
          </div>

          {qrUrl ? (
            <div className="flex flex-col items-center gap-1.5 rounded-xl border border-stone-200 bg-white p-3.5">
              <img src={qrUrl} alt="Bill UPI QR" className="h-36 w-36 rounded-lg" />
              <span className="text-xs font-medium text-stone-500">{labels.counter.scanUpiToPay}</span>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {onCommitAndSave ? (
              <Button
                type="button"
                size="sm"
                disabled={isCommitting}
                onClick={async () => {
                  setIsCommitting(true);
                  try {
                    await onCommitAndSave(bill);
                  } finally {
                    setIsCommitting(false);
                  }
                }}
              >
                <CheckCircle2 className="h-4 w-4" />
                {isCommitting ? labels.counter.committing : labels.counter.confirmCommitBill}
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
              {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
              {copied ? labels.counter.copied : labels.counter.copyReceipt}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> {labels.counter.printBill}
            </Button>
            {onSaveOffline ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void onSaveOffline(bill)}
              >
                <Database className="h-4 w-4" /> {labels.counter.saveBillOffline}
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
