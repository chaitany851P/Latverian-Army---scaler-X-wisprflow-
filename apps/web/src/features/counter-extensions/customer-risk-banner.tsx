"use client";

import { formatPaiseAsRupees, type SeedCustomer } from "@voicekhata/shared";
import { AlertTriangle, ShieldAlert, ShieldCheck, UserCheck } from "lucide-react";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";

interface CustomerRiskBannerProps {
  customer: SeedCustomer | null;
  udhaarPaise: number;
  locale: AppLocale;
}

export function CustomerRiskBanner({
  customer,
  udhaarPaise,
  locale
}: CustomerRiskBannerProps) {
  const labels = getFeatureLabels(locale);

  if (!customer) {
    if (udhaarPaise <= 0) {
      return null;
    }
    return (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-amber-900"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="space-y-0.5 text-sm">
          <p className="font-bold">{labels.counter.selectCustomerForUdhaar}</p>
          <p className="vk-mono-num text-xs text-amber-800">
            {labels.counter.newUdhaar}: ₹{formatPaiseAsRupees(udhaarPaise)}
          </p>
        </div>
      </div>
    );
  }

  const tier = customer.riskTier;
  const projectedBalance = customer.previousBalancePaise + Math.max(0, udhaarPaise);

  if (tier === "RED") {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-red-950"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
        <div className="flex-1 space-y-1 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              {customer.displayName} · {labels.counter.riskRedTitle}
            </span>
            <span className="rounded-full bg-red-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-red-950">
              RED TIER
            </span>
          </div>
          {udhaarPaise > 0 ? (
            <p className="text-xs font-semibold text-red-800">{labels.counter.riskRedWarning}</p>
          ) : null}
          <p className="vk-mono-num text-xs text-red-800">
            {labels.counter.previousBalance}: ₹{formatPaiseAsRupees(customer.previousBalancePaise)}
            {udhaarPaise > 0
              ? ` · ${labels.counter.newUdhaar}: ₹${formatPaiseAsRupees(udhaarPaise)} (Total ₹${formatPaiseAsRupees(projectedBalance)})`
              : ""}
          </p>
        </div>
      </div>
    );
  }

  if (tier === "AMBER") {
    return (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-amber-950"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="flex-1 space-y-1 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              {customer.displayName} · {labels.counter.riskAmberTitle}
            </span>
            <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-950">
              AMBER TIER
            </span>
          </div>
          <p className="vk-mono-num text-xs text-amber-800">
            {labels.counter.previousBalance}: ₹{formatPaiseAsRupees(customer.previousBalancePaise)}
            {udhaarPaise > 0
              ? ` · ${labels.counter.newUdhaar}: ₹${formatPaiseAsRupees(udhaarPaise)} (Total ₹${formatPaiseAsRupees(projectedBalance)})`
              : ""}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-950"
    >
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
      <div className="flex-1 space-y-1 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <UserCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            {customer.displayName} · {labels.counter.riskGreenTitle}
          </span>
          <span className="rounded-full bg-emerald-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-950">
            GREEN TIER
          </span>
        </div>
        <p className="vk-mono-num text-xs text-emerald-800">
          {labels.counter.previousBalance}: ₹{formatPaiseAsRupees(customer.previousBalancePaise)}
          {udhaarPaise > 0
            ? ` · ${labels.counter.newUdhaar}: ₹${formatPaiseAsRupees(udhaarPaise)}`
            : ""}
        </p>
      </div>
    </div>
  );
}
