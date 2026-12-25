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
import { AlertCircle, Check, Plus, Search, Wheat, Milk, Package, Bean, Carrot, Star } from "lucide-react";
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

  const [frequent, setFrequent] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const hi = locale === "hi";
  const list = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/);
    return (products ?? []).filter(p => {
      if (p.isActive === false || (frequent && !p.isFrequent)) return false;
      const text = [p.canonicalName, p.skuCode, p.categoryName, ...p.aliases].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    }).sort((a, b) => Number(b.isFrequent) - Number(a.isFrequent));
  }, [products, query, frequent]);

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

  if (!products?.length) {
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
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{hi ? "सामान" : "Products"}</h2>
        {products?.some(p => p.isFrequent && p.isActive !== false) && (
          <button type="button" aria-pressed={frequent}
            className="flex items-center gap-2 border border-stone-300 bg-white px-3 text-sm font-semibold aria-pressed:border-emerald-800 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-900"
            onClick={() => {
              setFrequent(!frequent);
              setLimit(40);
              setSelectedProductId(null);
              setStockError(null);
            }}>
            <Star aria-hidden="true" className="size-4" fill={frequent ? "#ffb548" : "none"} />
            {hi ? "अक्सर बिकने वाले" : "Frequent only"}
          </button>
        )}
      </div>
      <label className="flex min-h-12 items-center gap-3 rounded-lg border border-stone-300 bg-white px-3 focus-within:ring-2 focus-within:ring-emerald-700">
        <Search aria-hidden="true" className="size-5 shrink-0 text-stone-500" />
        <input type="search" value={query} className="min-w-0 flex-1 text-base"
          placeholder={hi ? "सामान का नाम या कोड खोजें" : "Find an item by name or code"}
          aria-label={hi ? "सामान खोजें" : "Search products"}
          onChange={event => {
            setQuery(event.target.value);
            if (event.target.value) setFrequent(false);
            setLimit(40);
            setSelectedProductId(null);
            setStockError(null);
          }} />
        <span role="status" className="text-sm text-stone-600">{list.length}</span>
      </label>
      {!list.length && <p role="status">{hi ? "कोई सामान नहीं मिला। दूसरा नाम आज़माएँ।" : "No matching products. Try another name or code."}</p>}

      {stockError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{stockError}</span>
        </div>
      ) : null}

      <div className="order-last grid max-h-96 gap-2 overflow-y-auto sm:grid-cols-2">
        {list.slice(0, limit).map((prod) => {
          const [Icon, tint] = /rice|atta|wheat/i.test(prod.canonicalName) ? [Wheat, "bg-amber-100 text-amber-900"] as const
            : /dal|bean/i.test(prod.canonicalName) ? [Bean, "bg-orange-100 text-orange-900"] as const
            : /milk|oil/i.test(prod.canonicalName) ? [Milk, "bg-sky-100 text-sky-900"] as const
            : /onion|potato|tomato/i.test(prod.canonicalName) ? [Carrot, "bg-emerald-100 text-emerald-900"] as const
            : [Package, "bg-stone-100 text-stone-700"] as const;
          const isSelected = prod.id === activeProduct?.id;
          const outOfStock = prod.availableQtyBase <= 0;
          return (
            <button
              key={prod.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => {
                setStockError(null);
                if (isSelected) {
                  setSelectedProductId(null);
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
              className={`grid min-h-20 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border border-stone-200 px-3 py-3 text-left text-sm focus-visible:-outline-offset-4 ${
                isSelected
                  ? "bg-emerald-50 text-emerald-950"
                  : outOfStock
                    ? "bg-stone-50 text-stone-600"
                    : "bg-white hover:border-emerald-700 hover:bg-emerald-50"
              }`}
            >
              <span className={"row-span-2 grid size-10 place-items-center rounded-xl " + tint}><Icon aria-hidden="true" className="size-5" /></span>
              <span className="col-start-2 row-start-1 break-words font-bold">
                {prod.canonicalName}
                <span className="block text-xs font-normal text-stone-600">
                {outOfStock
                  ? ent.quickTapExtra.outOfStockBadge
                  : formatBaseQty(
                      prod.availableQtyBase,
                      prod.baseUnit,
                      prod.sellUnitName,
                      prod.sellUnitBaseQty
                    )}
                </span>
              </span>
              <span className="col-start-2 row-start-2 font-semibold text-emerald-900">₹{formatPaiseAsRupees(prod.sellPricePaise)}<span className="text-xs font-normal">/{prod.sellUnitName}</span></span>
              {isSelected ? <Check aria-hidden="true" className="col-start-3 row-span-2 row-start-1 size-5 text-emerald-800" /> : <Plus aria-hidden="true" className="col-start-3 row-span-2 row-start-1 size-5 text-stone-500" />}
            </button>
          );
        })}
        {list.length > limit && (
          <button type="button" className="min-h-11 w-full font-semibold text-emerald-900"
            onClick={() => setLimit(previous => previous + 40)}>
            {hi ? "और सामान देखें" : "Show more products"}
          </button>
        )}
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
                  className="vk-mono-num min-h-11 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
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
