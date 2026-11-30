"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  rupeesToPaise,
  type BootstrapProduct,
  type StorePreset
} from "@voicekhata/shared";
import { Check, Package, Pencil, Search, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";

interface CatalogItemView {
  id: string;
  canonicalName: string;
  unitLabel: string;
  skuType: "packed" | "loose";
  sellPricePaise: number;
  costPricePaise?: number;
  aliases: string[];
}

interface InventoryCatalogListProps {
  locale: AppLocale;
  preset: StorePreset;
  products: BootstrapProduct[];
  isAuthenticated?: boolean;
  sandboxMrpOverrides: Record<string, number>;
  onUpdateMrp: (productId: string, canonicalName: string, nextMrpPaise: number) => Promise<void>;
}

export function InventoryCatalogList({
  locale,
  preset,
  products,
  isAuthenticated = true,
  sandboxMrpOverrides,
  onUpdateMrp
}: InventoryCatalogListProps) {
  const labels = getFeatureLabels(locale);
  const [searchText, setSearchText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [mrpInput, setMrpInput] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

  const items: CatalogItemView[] = useMemo(() => {
    const base: CatalogItemView[] =
      products.length > 0 || isAuthenticated
        ? products.map((p) => ({
            id: p.id,
            canonicalName: p.canonicalName,
            unitLabel: p.sellUnitName,
            skuType: p.skuType,
            sellPricePaise: sandboxMrpOverrides[p.id] ?? p.sellPricePaise,
            costPricePaise: p.costPricePaise,
            aliases: p.aliases
          }))
        : getCatalogForPreset(preset).map((s) => ({
            id: s.skuId,
            canonicalName: s.canonicalName,
            unitLabel: s.unitLabel,
            skuType: s.skuType,
            sellPricePaise: sandboxMrpOverrides[s.skuId] ?? s.sellPricePaise,
            aliases: s.aliases
          }));

    const q = searchText.trim().toLowerCase();
    const filtered = q
      ? base.filter(
          (item) =>
            item.canonicalName.toLowerCase().includes(q) ||
            item.aliases.some((a) => a.toLowerCase().includes(q))
        )
      : base;

    return [...filtered].sort((a, b) => a.canonicalName.localeCompare(b.canonicalName));
  }, [isAuthenticated, preset, products, sandboxMrpOverrides, searchText]);

  const startEditing = (item: CatalogItemView) => {
    setEditingId(item.id);
    setMrpInput(formatPaiseAsRupees(item.sellPricePaise));
  };

  const handleSaveMrp = async (e: FormEvent<HTMLFormElement>, item: CatalogItemView) => {
    e.preventDefault();
    const num = Number(mrpInput);
    if (!Number.isFinite(num) || num <= 0) {
      return;
    }
    const nextPaise = rupeesToPaise(num);
    setSavingId(item.id);
    try {
      await onUpdateMrp(item.id, item.canonicalName, nextPaise);
      setEditingId(null);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-3">
        <div className="flex items-center gap-2">
          <Package className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <h3 className="text-base font-bold text-stone-950">
            {labels.inventory.catalogListTitle} ({items.length})
          </h3>
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (items.length === 1 && items[0]) {
                  startEditing(items[0]);
                }
              }
            }}
            placeholder={labels.inventory.catalogSearchPlaceholder}
            className="min-h-[40px] w-full rounded-xl border border-stone-300 bg-[#F7F6F2] pl-9 pr-3 text-xs font-medium text-stone-950 placeholder:text-stone-400 focus:border-emerald-700 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
        {items.map((item) => {
          const isEditing = editingId === item.id;
          const isSaving = savingId === item.id;

          return (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-stone-950">{item.canonicalName}</span>
                  <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-semibold uppercase text-stone-600">
                    {item.skuType} · {item.unitLabel}
                  </span>
                </div>
                {item.costPricePaise !== undefined ? (
                  <p className="vk-mono-num text-xs text-stone-500">
                    {labels.inventory.costLabel}: ₹{formatPaiseAsRupees(item.costPricePaise)}
                  </p>
                ) : null}
              </div>

              {isEditing ? (
                <form
                  onSubmit={(e) => void handleSaveMrp(e, item)}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    autoFocus
                    aria-label={`${labels.inventory.mrpLabel} ${item.canonicalName}`}
                    value={mrpInput}
                    onChange={(e) => setMrpInput(e.target.value)}
                    className="vk-mono-num min-h-[38px] w-28 rounded-xl border border-emerald-600 bg-white px-2.5 text-sm font-bold text-stone-950 focus:outline-none"
                  />
                  <Button
                    type="submit"
                    disabled={isSaving}
                    className="min-h-[38px] px-3 text-xs font-bold"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {isSaving ? labels.common.saving : labels.inventory.saveMrpBtn}
                  </Button>
                  <button
                    type="button"
                    aria-label={labels.common.cancel}
                    onClick={() => setEditingId(null)}
                    className="inline-flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-xl border border-stone-300 bg-white text-stone-600 hover:bg-stone-50"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="vk-mono-num text-right">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                      {labels.inventory.mrpLabel}
                    </p>
                    <p className="text-sm font-extrabold text-stone-950">
                      ₹{formatPaiseAsRupees(item.sellPricePaise)}/{item.unitLabel}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => startEditing(item)}
                    className="min-h-[38px] px-3 text-xs font-semibold"
                  >
                    <Pencil className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    {labels.inventory.editMrpBtn}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
