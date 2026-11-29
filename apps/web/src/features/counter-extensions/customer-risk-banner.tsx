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
        className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900"
      >
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="space-y-0.5 text-base">
          <p className="font-semibold">{labels.counter.selectCustomerForUdhaar}</p>
          <p className="text-sm text-amber-800 tabular-nums">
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
        className="flex items-start gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900"
      >
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
        <div className="flex-1 space-y-1 text-base">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              {customer.displayName} · {labels.counter.riskRedTitle}
            </span>
            <span className="rounded-full bg-red-200 px-2.5 py-0.5 text-xs font-bold text-red-900">
              RED TIER
            </span>
          </div>
          {udhaarPaise > 0 ? (
            <p className="text-sm font-medium text-red-800">{labels.counter.riskRedWarning}</p>
          ) : null}
          <p className="text-sm text-red-800 tabular-nums">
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
        className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900"
      >
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="flex-1 space-y-1 text-base">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              {customer.displayName} · {labels.counter.riskAmberTitle}
            </span>
            <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-xs font-bold text-amber-900">
              AMBER TIER
            </span>
          </div>
          <p className="text-sm text-amber-800 tabular-nums">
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
      className="flex items-start gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-emerald-900"
    >
      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
      <div className="flex-1 space-y-1 text-base">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <UserCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            {customer.displayName} · {labels.counter.riskGreenTitle}
          </span>
          <span className="rounded-full bg-emerald-200 px-2.5 py-0.5 text-xs font-bold text-emerald-900">
            GREEN TIER
          </span>
        </div>
        <p className="text-sm text-emerald-800 tabular-nums">
          {labels.counter.previousBalance}: ₹{formatPaiseAsRupees(customer.previousBalancePaise)}
          {udhaarPaise > 0
            ? ` · ${labels.counter.newUdhaar}: ₹${formatPaiseAsRupees(udhaarPaise)}`
            : ""}
        </p>
      </div>
    </div>
  );
}
