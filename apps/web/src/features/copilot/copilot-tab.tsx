"use client";

import {
  formatPaiseAsRupees,
  rupeesToPaise,
  type BootstrapProduct,
  type CopilotDailyResponse,
  type CopilotProductAnalysisResponse,
  type StorePreset
} from "@voicekhata/shared";
import {
  AlertTriangle,
  Bot,
  Check,
  History,
  RefreshCw,
  Sparkles,
  TrendingUp,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import {
  decideCopilotAction,
  fetchCopilotDaily,
  fetchCopilotProductAnalysis,
  updateProductMrp
} from "../../lib/api-client";
import { getEnterpriseLabels, useAiTranslatedTexts } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";
import { InventoryCatalogList } from "../inventory/inventory-catalog-list";

type CopilotActionItem = CopilotDailyResponse["actions"][number];

interface CopilotTabProps {
  locale: AppLocale;
  shopId?: string;
  preset: StorePreset;
  products?: BootstrapProduct[];
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
}

const SESSION_SELECTED_PROD_KEY_PREFIX = "galla_copilot_selected_product_";

export function CopilotTab({
  locale,
  shopId,
  preset,
  products = [],
  isAuthenticated,
  isOnline,
  onDataChanged
}: CopilotTabProps) {
  const labels = getFeatureLabels(locale);
  const ent = getEnterpriseLabels(locale);

  // Blank default option ("") so dropdown never auto-selects arbitrarily
  const [selectedProductId, setSelectedProductId] = useState<string>("");
  const [analysis, setAnalysis] = useState<CopilotProductAnalysisResponse | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [newPriceRupees, setNewPriceRupees] = useState("");
  const [savingPrice, setSavingPrice] = useState(false);

  const [dailyData, setDailyData] = useState<CopilotDailyResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "EXECUTED" | "DISMISSED">("ALL");
  const [priceOverrides, setPriceOverrides] = useState<Record<string, string>>({});
  const [mrpOverrides, setMrpOverrides] = useState<Record<string, number>>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Restore last user-chosen product only if explicitly picked previously & still active in DB
  useEffect(() => {
    if (!shopId || typeof window === "undefined") {
      setSelectedProductId("");
      return;
    }
    try {
      const saved = window.sessionStorage.getItem(`${SESSION_SELECTED_PROD_KEY_PREFIX}${shopId}`);
      if (saved && products.some((p) => p.id === saved)) {
        setSelectedProductId(saved);
      } else {
        setSelectedProductId("");
      }
    } catch {
      setSelectedProductId("");
    }
  }, [shopId, products]);

  const handleSelectProduct = (nextId: string) => {
    setSelectedProductId(nextId);
    setNotice(null);
    setErrorMsg(null);
    if (shopId && typeof window !== "undefined") {
      try {
        if (nextId) {
          window.sessionStorage.setItem(`${SESSION_SELECTED_PROD_KEY_PREFIX}${shopId}`, nextId);
        } else {
          window.sessionStorage.removeItem(`${SESSION_SELECTED_PROD_KEY_PREFIX}${shopId}`);
        }
      } catch {
        // Ignore
      }
    }
  };

  const loadProductAnalysis = useCallback(
    async (prodId: string) => {
      if (!isAuthenticated || !shopId || !prodId) {
        setAnalysis(null);
        setNewPriceRupees("");
        return;
      }
      setIsAnalyzing(true);
      setErrorMsg(null);
      try {
        const res = await fetchCopilotProductAnalysis(prodId, locale);
        setAnalysis(res);
        setNewPriceRupees(formatPaiseAsRupees(res.metrics.suggestedSellPricePaise));
      } catch (err) {
        setAnalysis(null);
        setErrorMsg(err instanceof Error ? err.message : "Failed to load product analysis.");
      } finally {
        setIsAnalyzing(false);
      }
    },
    [isAuthenticated, locale, shopId]
  );

  useEffect(() => {
    if (selectedProductId) {
      void loadProductAnalysis(selectedProductId);
    } else {
      setAnalysis(null);
      setNewPriceRupees("");
    }
  }, [selectedProductId, loadProductAnalysis]);

  const loadDailyCopilot = useCallback(async () => {
    if (!isAuthenticated || !isOnline) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchCopilotDaily(locale);
      setDailyData(res);
      setPriceOverrides((prev) => {
        const next = { ...prev };
        for (const act of res.actions) {
          if (
            !next[act.id] &&
            (act.actionType === "PRICE_ADVISORY" || act.actionType === "EXPIRY_CLEARANCE") &&
            typeof act.payload["suggestedPricePaise"] === "number"
          ) {
            next[act.id] = formatPaiseAsRupees(Number(act.payload["suggestedPricePaise"]));
          }
        }
        return next;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : labels.copilot.updateFailedError);
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, isOnline, labels.copilot.updateFailedError, locale]);

  useEffect(() => {
    void loadDailyCopilot();
  }, [loadDailyCopilot]);

  const handleSaveManualPrice = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!analysis) return;
    const val = Number(newPriceRupees);
    if (!Number.isFinite(val) || val <= 0) {
      setErrorMsg(labels.copilot.overrideInvalidError);
      return;
    }
    const nextPaise = rupeesToPaise(val);
    setSavingPrice(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await updateProductMrp(analysis.product.id, { sellPricePaise: nextPaise });
      setNotice(ent.copilotExtra.priceUpdatedToast);
      await loadProductAnalysis(analysis.product.id);
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : labels.copilot.updateFailedError);
    } finally {
      setSavingPrice(false);
    }
  };

  const handleCatalogMrpUpdate = async (
    productId: string,
    canonicalName: string,
    nextMrpPaise: number
  ) => {
    await updateProductMrp(productId, { sellPricePaise: nextMrpPaise });
    setMrpOverrides((prev) => ({ ...prev, [productId]: nextMrpPaise }));
    setNotice(`${canonicalName}: ₹${formatPaiseAsRupees(nextMrpPaise)}`);
    if (selectedProductId === productId) {
      await loadProductAnalysis(productId);
    }
    await onDataChanged?.();
  };

  const handleDecision = async (action: CopilotActionItem, decision: "APPROVED" | "DISMISSED") => {
    setErrorMsg(null);
    setNotice(null);
    let overridePricePaise: number | undefined;
    if (
      decision === "APPROVED" &&
      (action.actionType === "PRICE_ADVISORY" || action.actionType === "EXPIRY_CLEARANCE")
    ) {
      const parsed = Number(priceOverrides[action.id]);
      if (Number.isFinite(parsed) && parsed > 0) {
        overridePricePaise = rupeesToPaise(parsed);
      }
    }

    setResolvingId(action.id);
    try {
      await decideCopilotAction(action.id, {
        decision,
        ...(overridePricePaise !== undefined ? { overridePricePaise } : {})
      });
      setNotice(
        decision === "APPROVED" ? labels.copilot.approvedLiveNotice : labels.copilot.dismissedLiveNotice
      );
      await loadDailyCopilot();
      if (selectedProductId) {
        await loadProductAnalysis(selectedProductId);
      }
      await onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : labels.copilot.updateFailedError);
    } finally {
      setResolvingId(null);
    }
  };

  const actions = useMemo(() => {
    const all = dailyData?.actions ?? [];
    return statusFilter === "ALL" ? all : all.filter((a) => a.status === statusFilter);
  }, [dailyData?.actions, statusFilter]);

  // Dynamic translation for daily advisory headlines using Gemini/Ollama cache
  const rawAdvisoryTitles = useMemo(
    () =>
      actions.map((act) => {
        const name = String(act.payload["canonicalName"] ?? act.payload["displayName"] ?? "Item");
        if (act.actionType === "PRICE_ADVISORY") return `${labels.copilot.priceAdvisoryPrefix}: ${name}`;
        if (act.actionType === "EXPIRY_CLEARANCE") return `${labels.copilot.clearancePrefix}: ${name}`;
        if (act.actionType === "RESTOCK_PO") return `${labels.copilot.restockPrefix}: ${name}`;
        return `${labels.copilot.overdueUdhaarPrefix}: ${name}`;
      }),
    [actions, labels.copilot]
  );
  const translatedTitles = useAiTranslatedTexts(rawAdvisoryTitles, locale, "copilot");

  return (
    <div className="space-y-6">
      {/* 1. Header + Product Selector Dropdown (Blank default option) */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-stone-950">
              <Sparkles className="h-6 w-6 text-emerald-700" aria-hidden="true" />
              {labels.copilot.title}
            </h1>
            <p className="mt-1 text-sm text-stone-600">{labels.copilot.subtitle}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void loadDailyCopilot();
              if (selectedProductId) void loadProductAnalysis(selectedProductId);
            }}
            disabled={isLoading || isAnalyzing}
          >
            <RefreshCw className={`h-4 w-4 ${isLoading || isAnalyzing ? "animate-spin" : ""}`} />
            {labels.common.refresh}
          </Button>
        </div>

        <div className="mt-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-stone-600">
              {ent.copilotExtra.selectItemLabel}
            </span>
            <select
              value={selectedProductId}
              onChange={(e) => handleSelectProduct(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm font-semibold text-stone-950 focus:border-emerald-700 focus:outline-none"
            >
              <option value="">{ent.copilotExtra.selectBlankOption}</option>
              {[...products]
                .sort((a, b) => a.canonicalName.localeCompare(b.canonicalName))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.canonicalName} — ₹{formatPaiseAsRupees(p.sellPricePaise)}/{p.sellUnitName}
                  </option>
                ))}
            </select>
          </label>
        </div>
      </section>

      {errorMsg ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* 2. Dynamic DB + AI Product Price & Dead-Stock Analysis ABOVE the catalog */}
      {selectedProductId ? (
        analysis ? (
          <section className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                    <Bot className="h-3.5 w-3.5" />
                    {analysis.aiProvider === "rule-engine"
                      ? ent.copilotExtra.ruleEngineBadge
                      : `${ent.copilotExtra.aiPoweredBadge} (${analysis.aiProvider})`}
                  </span>
                  <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-bold text-stone-800">
                    {ent.copilotExtra.classificationLabels[analysis.metrics.classification]}
                  </span>
                </div>
                <h2 className="mt-2 text-xl font-extrabold text-stone-950">{analysis.headline}</h2>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-3">
                <p className="text-[11px] font-semibold uppercase text-stone-500">
                  {ent.copilotExtra.currentStock}
                </p>
                <p className="vk-mono-num mt-1 text-base font-extrabold text-stone-950">
                  {analysis.metrics.availableFormatted}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-3">
                <p className="text-[11px] font-semibold uppercase text-stone-500">
                  {ent.copilotExtra.lockedCapital}
                </p>
                <p className="vk-mono-num mt-1 text-base font-extrabold text-stone-950">
                  ₹{formatPaiseAsRupees(analysis.metrics.lockedCapitalPaise)}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-3">
                <p className="text-[11px] font-semibold uppercase text-stone-500">
                  {ent.copilotExtra.sales30d}
                </p>
                <p className="vk-mono-num mt-1 text-base font-extrabold text-stone-950">
                  {analysis.metrics.sales30dUnits} {analysis.product.sellUnitName}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-3">
                <p className="text-[11px] font-semibold uppercase text-stone-500">
                  {ent.copilotExtra.currentPrice}
                </p>
                <p className="vk-mono-num mt-1 text-base font-extrabold text-stone-950">
                  ₹{formatPaiseAsRupees(analysis.product.sellPricePaise)}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3">
                <p className="text-[11px] font-semibold uppercase text-emerald-800">
                  {ent.copilotExtra.suggestedPrice}
                </p>
                <p className="vk-mono-num mt-1 text-base font-extrabold text-emerald-950">
                  ₹{formatPaiseAsRupees(analysis.metrics.suggestedSellPricePaise)}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-3.5 text-sm leading-relaxed text-stone-800">
              <p className="flex items-start gap-2">
                <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <span>{analysis.aiSummary}</span>
              </p>
            </div>

            <form onSubmit={(e) => void handleSaveManualPrice(e)} className="flex flex-wrap items-end gap-3">
              <label className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-stone-600">
                  {ent.copilotExtra.newPriceInputLabel}
                </span>
                <input
                  type="number"
                  required
                  min="0.01"
                  step="0.01"
                  value={newPriceRupees}
                  onChange={(e) => setNewPriceRupees(e.target.value)}
                  className="vk-mono-num block min-h-[44px] w-44 rounded-xl border border-stone-300 px-3.5 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>
              <Button type="submit" disabled={savingPrice} className="min-h-[44px] px-5">
                <Check className="h-4 w-4" />
                {savingPrice ? labels.common.saving : ent.copilotExtra.applyPriceBtn}
              </Button>
            </form>

            {/* Price History */}
            <div className="border-t border-stone-100 pt-3">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-600">
                <History className="h-3.5 w-3.5" />
                {ent.copilotExtra.priceHistoryTitle}
              </h3>
              {analysis.priceHistory.length > 0 ? (
                <div className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
                  {analysis.priceHistory.slice(0, 8).map((ph) => (
                    <div key={ph.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span className="font-medium text-stone-700">
                        {ph.reason ?? ph.source} · {ph.changedAt.slice(0, 10)}
                      </span>
                      <span className="vk-mono-num font-bold text-stone-950">
                        {ph.oldSellPricePaise !== undefined && ph.oldSellPricePaise !== null
                          ? `₹${formatPaiseAsRupees(ph.oldSellPricePaise)} → ₹${formatPaiseAsRupees(ph.newSellPricePaise ?? 0)}`
                          : `Cost ₹${formatPaiseAsRupees(ph.oldCostPricePaise ?? 0)} → ₹${formatPaiseAsRupees(ph.newCostPricePaise ?? 0)}`}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-1.5 text-xs text-stone-500">{ent.copilotExtra.noPriceHistory}</p>
              )}
            </div>
          </section>
        ) : isAnalyzing ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-600">
            Loading DB & AI analysis...
          </div>
        ) : null
      ) : (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white/70 p-5 text-sm text-stone-600">
          {ent.copilotExtra.noProductSelectedHint}
        </div>
      )}

      {/* 3. Daily Action Advisories */}
      <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-stone-950">
            {labels.copilot.runDateLabel}: {dailyData?.runDate ?? new Date().toISOString().slice(0, 10)}
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: "ALL", label: labels.copilot.filterAll },
                { key: "PENDING", label: labels.copilot.filterPending },
                { key: "EXECUTED", label: labels.copilot.filterExecuted },
                { key: "DISMISSED", label: labels.copilot.filterDismissed }
              ] as const
            ).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`min-h-[36px] rounded-xl border px-3 text-xs font-semibold ${
                  statusFilter === key
                    ? "border-stone-900 bg-stone-900 text-white"
                    : "border-stone-200 bg-stone-50 text-stone-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {actions.length === 0 ? (
          <p className="text-sm text-stone-500">{labels.copilot.noActions}</p>
        ) : (
          <div className="space-y-3">
            {actions.map((act, idx) => {
              const title = translatedTitles[idx] ?? rawAdvisoryTitles[idx] ?? act.actionType;
              const isPrice = act.actionType === "PRICE_ADVISORY" || act.actionType === "EXPIRY_CLEARANCE";
              const isPending = act.status === "PENDING";
              return (
                <div key={act.id} className="rounded-xl border border-stone-200 bg-[#FAF9F6] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-stone-950">{title}</h3>
                    <span className="rounded-full border border-stone-300 bg-white px-2.5 py-0.5 text-xs font-bold text-stone-700">
                      {act.status}
                    </span>
                  </div>
                  {isPending ? (
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      {isPrice ? (
                        <input
                          type="number"
                          aria-label={labels.copilot.overridePriceLabel}
                          step="0.01"
                          min="0.01"
                          value={priceOverrides[act.id] ?? ""}
                          onChange={(e) =>
                            setPriceOverrides((prev) => ({ ...prev, [act.id]: e.target.value }))
                          }
                          className="vk-mono-num min-h-[40px] w-32 rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold"
                        />
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        disabled={resolvingId === act.id}
                        onClick={() => void handleDecision(act, "APPROVED")}
                      >
                        <Check className="h-4 w-4" />
                        {labels.copilot.approveApply}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={resolvingId === act.id}
                        onClick={() => void handleDecision(act, "DISMISSED")}
                      >
                        <X className="h-4 w-4" />
                        {labels.copilot.dismiss}
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Store Catalog & MRP strictly at BOTTOM of Copilot page */}
      <InventoryCatalogList
        locale={locale}
        preset={preset}
        products={products}
        isAuthenticated={isAuthenticated}
        sandboxMrpOverrides={mrpOverrides}
        onUpdateMrp={handleCatalogMrpUpdate}
      />
    </div>
  );
}
