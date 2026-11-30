"use client";

import {
  formatPaiseAsRupees,
  type AnalyticsRange,
  type AnalyticsResponse
} from "@voicekhata/shared";
import { BarChart3, RefreshCw, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { fetchAnalytics } from "../../lib/api-client";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { useWorkspace } from "../shell/workspace-provider";

const RANGES: AnalyticsRange[] = [
  "today",
  "yesterday",
  "week",
  "month",
  "month_wise",
  "year_wise",
  "custom"
];

export function AnalysisTab() {
  const { activeShop, locale } = useWorkspace();
  const ent = getEnterpriseLabels(locale);

  const [range, setRange] = useState<AnalyticsRange>("month");
  const [fromDate, setFromDate] = useState(() => new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (selectedRange = range, f = fromDate, t = toDate) => {
      if (!activeShop) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetchAnalytics({
          range: selectedRange,
          ...(selectedRange === "custom" ? { from: f, to: t } : {})
        });
        setData(res);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load analytics.");
      } finally {
        setLoading(false);
      }
    },
    [activeShop, fromDate, range, toDate]
  );

  useEffect(() => {
    if (range !== "custom") {
      void loadAnalytics(range);
    }
  }, [loadAnalytics, range]);

  const maxTrendVal = Math.max(
    100,
    ...(data?.trendSeries.map((pt) => Math.max(pt.salesPaise, pt.purchasesPaise, pt.expensesPaise)) ?? [100])
  );

  return (
    <main className="space-y-6 px-4 py-6 sm:px-6">
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-stone-950">
              <BarChart3 className="h-6 w-6 text-emerald-700" aria-hidden="true" />
              {ent.analysis.title}
            </h1>
            <p className="mt-1 text-sm text-stone-600">{ent.analysis.subtitle}</p>
          </div>
          <Button type="button" variant="outline" disabled={loading} onClick={() => void loadAnalytics()}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`min-h-[38px] rounded-xl border px-3.5 text-xs font-bold transition-colors ${
                range === r
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
              }`}
            >
              {ent.analysis.ranges[r]}
            </button>
          ))}
        </div>

        {range === "custom" ? (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-xs font-semibold text-stone-600">
              <span>{ent.analysis.fromLabel}</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="block rounded-xl border border-stone-300 px-3 py-2 text-sm text-stone-900"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-stone-600">
              <span>{ent.analysis.toLabel}</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="block rounded-xl border border-stone-300 px-3 py-2 text-sm text-stone-900"
              />
            </label>
            <Button type="button" size="sm" onClick={() => void loadAnalytics("custom", fromDate, toDate)}>
              {ent.analysis.applyCustomBtn}
            </Button>
          </div>
        ) : null}
      </section>

      {errorMsg ? (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">
          {errorMsg}
        </div>
      ) : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-semibold uppercase text-stone-500">{ent.analysis.totalSales}</p>
              <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
                ₹{formatPaiseAsRupees(data.kpis.totalSalesPaise)}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                {ent.analysis.txCount}: {data.kpis.transactionCount}
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-xs">
              <p className="text-xs font-semibold uppercase text-emerald-900">{ent.analysis.netProfit}</p>
              <p className="vk-mono-num mt-1 text-2xl font-extrabold text-emerald-950">
                ₹{formatPaiseAsRupees(data.kpis.netProfitPaise)}
              </p>
              <p className="mt-1 text-xs text-emerald-800">
                {ent.analysis.grossProfit}: ₹{formatPaiseAsRupees(data.kpis.grossProfitPaise)}
              </p>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-semibold uppercase text-stone-500">{ent.analysis.totalPurchases}</p>
              <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
                ₹{formatPaiseAsRupees(data.kpis.totalPurchasesPaise)}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                {ent.analysis.totalExpenses}: ₹{formatPaiseAsRupees(data.kpis.totalExpensesPaise)}
              </p>
            </div>
            <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-semibold uppercase text-stone-500">{ent.analysis.stockValuationCost}</p>
              <p className="vk-mono-num mt-1 text-2xl font-extrabold text-stone-950">
                ₹{formatPaiseAsRupees(data.kpis.stockValuationCostPaise)}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                {ent.analysis.stockValuationMrp}: ₹{formatPaiseAsRupees(data.kpis.stockValuationMrpPaise)}
              </p>
            </div>
          </div>

          {/* Trend Bar Chart */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-2 text-lg font-bold text-stone-950">
              <TrendingUp className="h-5 w-5 text-emerald-700" />
              {ent.analysis.trendChartTitle}
            </h2>
            {data.trendSeries.length === 0 ? (
              <p className="mt-4 text-sm text-stone-500">{ent.analysis.noDataInRange}</p>
            ) : (
              <div className="mt-4 flex items-end gap-2 overflow-x-auto pb-2">
                {data.trendSeries.map((pt) => {
                  const salesPct = Math.round((pt.salesPaise / maxTrendVal) * 120);
                  const purchPct = Math.round((pt.purchasesPaise / maxTrendVal) * 120);
                  const expPct = Math.round((pt.expensesPaise / maxTrendVal) * 120);
                  return (
                    <div key={pt.dateKey} className="flex min-w-[74px] flex-col items-center gap-1.5">
                      <span className="sr-only">
                        {`${pt.label}: ${ent.analysis.totalSales} ₹${formatPaiseAsRupees(pt.salesPaise)}, ${ent.analysis.totalPurchases} ₹${formatPaiseAsRupees(pt.purchasesPaise)}, ${ent.analysis.totalExpenses} ₹${formatPaiseAsRupees(pt.expensesPaise)}`}
                      </span>
                      <div className="flex h-32 items-end gap-1" aria-hidden="true">
                        <div
                          title={`Sales: ₹${formatPaiseAsRupees(pt.salesPaise)}`}
                          style={{ height: `${Math.max(4, salesPct)}px` }}
                          className="w-3 rounded-t bg-emerald-600"
                        />
                        <div
                          title={`Purchases: ₹${formatPaiseAsRupees(pt.purchasesPaise)}`}
                          style={{ height: `${Math.max(4, purchPct)}px` }}
                          className="w-3 rounded-t bg-amber-500"
                        />
                        <div
                          title={`Expenses: ₹${formatPaiseAsRupees(pt.expensesPaise)}`}
                          style={{ height: `${Math.max(4, expPct)}px` }}
                          className="w-3 rounded-t bg-stone-500"
                        />
                      </div>
                      <span className="vk-mono-num text-[10px] font-semibold text-stone-600">{pt.label}</span>
                      <span className="vk-mono-num text-[10px] font-bold text-emerald-700">
                        ₹{formatPaiseAsRupees(pt.salesPaise)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="grid gap-5 lg:grid-cols-3">
            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <h3 className="text-base font-bold text-stone-950">{ent.analysis.bestSellingTitle}</h3>
              {data.bestSelling.length === 0 ? (
                <p className="mt-2 text-xs text-stone-500">{ent.analysis.noDataInRange}</p>
              ) : (
                <div className="mt-3 divide-y divide-stone-100">
                  {data.bestSelling.map((item) => (
                    <div key={item.productId} className="flex items-center justify-between py-2 text-sm">
                      <div>
                        <p className="font-semibold text-stone-900">{item.canonicalName}</p>
                        <p className="text-xs text-stone-500">{item.qtySoldFormatted}</p>
                      </div>
                      <span className="vk-mono-num font-bold text-emerald-800">
                        ₹{formatPaiseAsRupees(item.revenuePaise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <h3 className="text-base font-bold text-stone-950">{ent.analysis.slowMovingTitle}</h3>
              {data.slowMoving.length === 0 ? (
                <p className="mt-2 text-xs text-stone-500">{ent.analysis.noDataInRange}</p>
              ) : (
                <div className="mt-3 divide-y divide-stone-100">
                  {data.slowMoving.map((item) => (
                    <div key={item.productId} className="flex items-center justify-between py-2 text-sm">
                      <div>
                        <p className="font-semibold text-stone-900">{item.canonicalName}</p>
                        <p className="text-xs text-stone-500">{item.availableFormatted}</p>
                      </div>
                      <span className="vk-mono-num font-bold text-stone-800">
                        ₹{formatPaiseAsRupees(item.lockedCapitalPaise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
              <h3 className="text-base font-bold text-stone-950">{ent.analysis.deadStockTitle}</h3>
              {data.deadStock.length === 0 ? (
                <p className="mt-2 text-xs text-stone-500">{ent.analysis.noDataInRange}</p>
              ) : (
                <div className="mt-3 divide-y divide-stone-100">
                  {data.deadStock.map((item) => (
                    <div key={item.productId} className="flex items-center justify-between py-2 text-sm">
                      <div>
                        <p className="font-semibold text-stone-900">{item.canonicalName}</p>
                        <p className="text-xs text-stone-500">{item.availableFormatted}</p>
                      </div>
                      <span className="vk-mono-num font-bold text-amber-800">
                        ₹{formatPaiseAsRupees(item.lockedCapitalPaise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}
    </main>
  );
}
