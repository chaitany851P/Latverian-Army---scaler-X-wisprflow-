"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  type BootstrapProduct,
  type StorePreset
} from "@voicekhata/shared";
import { Plus, Zap } from "lucide-react";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import type {
  CounterActiveCartBridge,
  QuickTapSkuInput
} from "../playground/counter-bench.types";

interface QuickTapGridProps {
  bridge: CounterActiveCartBridge;
  locale: AppLocale;
  preset: StorePreset;
  products?: BootstrapProduct[];
}

interface QuickTapDisplayItem {
  input: QuickTapSkuInput;
  availableDisplay?: string;
}

export function QuickTapGrid({
  bridge,
  locale,
  preset,
  products
}: QuickTapGridProps) {
  const labels = getFeatureLabels(locale);

  const items: QuickTapDisplayItem[] =
    products && products.length > 0
      ? (() => {
          const frequent = products.filter((p) => p.isFrequent);
          const list = (frequent.length > 0 ? frequent : products).slice(0, 8);
          return list.map((p) => ({
            input: {
              skuId: p.id,
              canonicalName: p.canonicalName,
              skuType: p.skuType,
              unitLabel: p.sellUnitName,
              baseMultiplier: p.sellUnitBaseQty,
              sellPricePaise: p.sellPricePaise,
              gstPercent: Math.round(p.gstRateBps / 100)
            },
            availableDisplay:
              p.skuType === "loose" && p.baseUnit !== "pcs"
                ? `${Math.round(p.availableQtyBase / Math.max(1, p.sellUnitBaseQty))} ${p.sellUnitName}`
                : `${p.availableQtyBase} ${p.sellUnitName}`
          }));
        })()
      : getCatalogForPreset(preset)
          .slice(0, 8)
          .map((sku) => ({
            input: {
              skuId: sku.skuId,
              canonicalName: sku.canonicalName,
              skuType: sku.skuType,
              unitLabel: sku.unitLabel,
              baseMultiplier: sku.baseMultiplier,
              sellPricePaise: sku.sellPricePaise,
              gstPercent: sku.gstPercent
            }
          }));

  if (items.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={labels.counter.quickTapTitle}
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">
            {labels.counter.quickTapTitle}
          </h2>
        </div>
        <span className="text-sm text-slate-500">{labels.counter.quickTapHint}</span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map(({ input, availableDisplay }) => (
          <button
            key={input.skuId}
            type="button"
            onClick={() => bridge.addQuickTapItem(input)}
            className="flex min-h-[56px] flex-col items-start justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left transition-colors hover:border-emerald-500 hover:bg-emerald-50/70 active:bg-emerald-100"
          >
            <div className="flex w-full items-start justify-between gap-1">
              <span className="line-clamp-2 text-sm font-semibold text-slate-900">
                {input.canonicalName}
              </span>
              <Plus className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            </div>
            <div className="mt-1 flex w-full items-center justify-between gap-1 text-xs text-slate-600 tabular-nums">
              <span className="font-bold text-emerald-800">
                ₹{formatPaiseAsRupees(input.sellPricePaise)}/{input.unitLabel}
              </span>
              {availableDisplay ? (
                <span className="text-slate-500">{availableDisplay}</span>
              ) : null}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
