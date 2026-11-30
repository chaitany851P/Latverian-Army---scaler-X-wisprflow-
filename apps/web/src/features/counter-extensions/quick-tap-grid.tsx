"use client";

import {
  buildDynamicQuickQuantities,
  computeLinePricePaise,
  convertQtyToBase,
  formatBaseQty,
  formatPaiseAsRupees,
  getCompatibleUnits,
  type BootstrapProduct,
  type StorePreset
} from "@voicekhata/shared";
import { AlertCircle, Plus, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import type { CounterActiveCartBridge, QuickTapSkuInput } from "../playground/counter-bench.types";

interface QuickTapGridProps {
  bridge: CounterActiveCartBridge;
  locale: AppLocale;
  preset: StorePreset;
  products?: BootstrapProduct[];
}

export function QuickTapGrid({
  bridge,
  locale,
  products
}: QuickTapGridProps) {
  const labels = getFeatureLabels(locale);
  const ent = getEnterpriseLabels(locale);

  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [customQty, setCustomQty] = useState("1");
  const [selectedUnitCode, setSelectedUnitCode] = useState("");
  const [stockError, setStockError] = useState<string | null>(null);

  const list = useMemo(() => {
    if (!products || products.length === 0) return [];
    const frequent = products.filter((p) => p.isFrequent);
    return (frequent.length > 0 ? frequent : products).slice(0, 12);
  }, [products]);

  const activeProduct = useMemo(
    () => list.find((p) => p.id === selectedProductId) ?? null,
    [list, selectedProductId]
  );

  const compatibleUnits = useMemo(() => {
    if (!activeProduct) return [];
    return getCompatibleUnits(
      activeProduct.baseUnit,
      activeProduct.sellUnitName,
      activeProduct.sellUnitBaseQty
    );
  }, [activeProduct]);

  const quickPresets = useMemo(() => {
    if (!activeProduct) return [];
    return buildDynamicQuickQuantities({
      baseUnit: activeProduct.baseUnit,
      skuType: activeProduct.skuType,
      sellUnitName: activeProduct.sellUnitName,
      sellUnitBaseQty: activeProduct.sellUnitBaseQty,
      sellPricePaise: activeProduct.sellPricePaise,
      ...(activeProduct.unitPresets && activeProduct.unitPresets.length > 0
        ? {
            unitPresets: activeProduct.unitPresets.map((up) => ({
              label: up.label,
              qtyBase: up.qtyBase,
              unitName: up.unitName,
              sortOrder: up.sortOrder
            }))
          }
        : {})
    });
  }, [activeProduct]);

  const effectiveUnitCode =
    selectedUnitCode && compatibleUnits.some((u) => u.code === selectedUnitCode)
      ? selectedUnitCode
      : (compatibleUnits[0]?.code ?? "pcs");

  const qtyNum = Number(customQty);
  const convertedQtyBase = activeProduct
    ? convertQtyToBase(
        Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 0,
        effectiveUnitCode,
        activeProduct.baseUnit,
        activeProduct.sellUnitBaseQty
      )
    : null;

  const previewPricePaise =
    activeProduct && convertedQtyBase
      ? computeLinePricePaise(
          convertedQtyBase,
          activeProduct.sellPricePaise,
          activeProduct.sellUnitBaseQty
        )
      : 0;

  if (list.length === 0) {
    return null;
  }

  const addWithStockCheck = (prod: BootstrapProduct, qtyBaseToAdd: number) => {
    setStockError(null);
    const alreadyInCart =
      bridge.parsed?.draft.items.find((i) => i.skuId === prod.id)?.quantityBase ?? 0;
    if (prod.availableQtyBase > 0 && alreadyInCart + qtyBaseToAdd > prod.availableQtyBase) {
      setStockError(
        `${ent.quickTapExtra.insufficientStockError} (${formatBaseQty(
          prod.availableQtyBase,
          prod.baseUnit,
          prod.sellUnitName,
          prod.sellUnitBaseQty
        )}).`
      );
      return;
    }
    if (prod.availableQtyBase <= 0) {
      setStockError(`${prod.canonicalName}: ${ent.quickTapExtra.outOfStockBadge}`);
      return;
    }

    const input: QuickTapSkuInput = {
      skuId: prod.id,
      canonicalName: prod.canonicalName,
      skuType: prod.skuType,
      unitLabel: prod.sellUnitName,
      baseMultiplier: Math.max(1, prod.sellUnitBaseQty),
      sellPricePaise: prod.sellPricePaise,
      gstPercent: Math.round(prod.gstRateBps / 100),
      quantityBaseToAdd: qtyBaseToAdd
    };
    bridge.addQuickTapItem(input);
  };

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

      {stockError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{stockError}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {list.map((prod) => {
          const isSelected = prod.id === activeProduct?.id;
          const outOfStock = prod.availableQtyBase <= 0;
          return (
            <button
              key={prod.id}
              type="button"
              onClick={() => {
                setStockError(null);
                if (isSelected) {
                  addWithStockCheck(prod, Math.max(1, prod.sellUnitBaseQty));
                } else {
                  setSelectedProductId(prod.id);
                  setCustomQty("1");
                  const units = getCompatibleUnits(
                    prod.baseUnit,
                    prod.sellUnitName,
                    prod.sellUnitBaseQty
                  );
                  setSelectedUnitCode(units[0]?.code ?? prod.baseUnit);
                }
              }}
              className={`group flex min-h-[76px] cursor-pointer flex-col items-start justify-between rounded-xl border px-3 py-2.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${
                isSelected
                  ? "border-emerald-700 bg-emerald-50/70 ring-1 ring-emerald-700/30"
                  : outOfStock
                    ? "border-stone-200 bg-stone-50 opacity-70"
                    : "border-stone-200 bg-[#FAF9F6] hover:border-emerald-600/60 hover:bg-emerald-50/40"
              }`}
            >
              <span className="flex w-full items-start justify-between gap-1 text-xs font-bold leading-snug text-stone-900">
                <span className="line-clamp-2">{prod.canonicalName}</span>
                <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
              </span>
              <span className="vk-mono-num mt-1.5 text-[11px] font-medium text-stone-600">
                ₹{formatPaiseAsRupees(prod.sellPricePaise)}/{prod.sellUnitName} ·{" "}
                {outOfStock
                  ? ent.quickTapExtra.outOfStockBadge
                  : formatBaseQty(
                      prod.availableQtyBase,
                      prod.baseUnit,
                      prod.sellUnitName,
                      prod.sellUnitBaseQty
                    )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Dynamic Unit & Quantity Bar driven completely by selected product's baseUnit/presets */}
      {activeProduct ? (
        <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-stone-950">{activeProduct.canonicalName}</p>
            <div className="flex flex-wrap gap-1.5">
              {quickPresets.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => addWithStockCheck(activeProduct, opt.qtyBase)}
                  className="vk-mono-num rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                >
                  +{opt.label} (₹{formatPaiseAsRupees(opt.pricePaise)})
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-12">
            <label className="space-y-1 sm:col-span-4">
              <span className="text-[11px] font-semibold uppercase text-stone-600">
                {ent.quickTapExtra.qtyLabel}
              </span>
              <input
                type="number"
                min="0.01"
                step="any"
                value={customQty}
                onChange={(e) => setCustomQty(e.target.value)}
                className="vk-mono-num w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-sm font-semibold text-stone-950 focus:border-emerald-700 focus:outline-none"
              />
            </label>

            <label className="space-y-1 sm:col-span-4">
              <span className="text-[11px] font-semibold uppercase text-stone-600">
                {ent.quickTapExtra.unitLabel}
              </span>
              <select
                value={effectiveUnitCode}
                onChange={(e) => setSelectedUnitCode(e.target.value)}
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-sm font-semibold text-stone-950 focus:border-emerald-700 focus:outline-none"
              >
                {compatibleUnits.map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center justify-between gap-2 sm:col-span-4 sm:justify-end">
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase text-stone-500">
                  {ent.quickTapExtra.linePriceLabel}
                </p>
                <p className="vk-mono-num text-sm font-bold text-stone-950">
                  ₹{formatPaiseAsRupees(previewPricePaise)}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={!convertedQtyBase}
                onClick={() => {
                  if (convertedQtyBase) {
                    addWithStockCheck(activeProduct, convertedQtyBase);
                  }
                }}
                className="min-h-[38px] px-3"
              >
                {ent.quickTapExtra.addBtn}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
