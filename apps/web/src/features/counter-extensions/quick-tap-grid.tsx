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
      className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-[0_1px_6px_rgba(28,25,23,0.04)] sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
            <Zap className="h-4 w-4" aria-hidden="true" />
          </span>
          <h2 className="text-sm font-bold uppercase tracking-wider text-stone-900">
            {labels.counter.quickTapTitle}
          </h2>
        </div>
        <span className="text-xs font-medium text-stone-500">{labels.counter.quickTapHint}</span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {items.map(({ input, availableDisplay }) => (
          <button
            key={input.skuId}
            type="button"
            onClick={() => bridge.addQuickTapItem(input)}
            className="group flex min-h-[72px] cursor-pointer flex-col items-start justify-between rounded-xl border border-stone-200 bg-[#FAF9F6] px-3 py-2.5 text-left shadow-[0_1px_0_rgba(28,25,23,0.04)] transition-all duration-150 hover:border-emerald-600/60 hover:bg-emerald-50/50 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
          >
            <div className="flex w-full items-start justify-between gap-1.5">
              <span className="line-clamp-2 text-xs font-bold leading-snug text-stone-900">
                {input.canonicalName}
              </span>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white text-emerald-700 ring-1 ring-stone-200 transition-colors group-hover:bg-emerald-700 group-hover:text-white group-hover:ring-emerald-700">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="vk-mono-num mt-2 flex w-full items-center justify-between gap-1 text-[11px]">
              <span className="font-bold text-emerald-800">
                ₹{formatPaiseAsRupees(input.sellPricePaise)}/{input.unitLabel}
              </span>
              {availableDisplay ? (
                <span className="shrink-0 whitespace-nowrap rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-stone-500 ring-1 ring-stone-200/70">
                  {availableDisplay}
                </span>
              ) : null}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
