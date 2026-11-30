"use client";

import {
  formatPaiseAsRupees,
  rupeesToPaise,
  type CopilotDailyResponse
} from "@voicekhata/shared";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  PackagePlus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
  XCircle
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import {
  ApiError,
  decideCopilotAction,
  fetchCopilotDaily
} from "../../lib/api-client";
import { formatCopilotAction } from "../../messages/copilot-formatter";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";

interface CopilotTabProps {
  locale: AppLocale;
  shopId?: string;
  isAuthenticated: boolean;
  isOnline: boolean;
  onDataChanged?: () => void | Promise<void>;
}

type CopilotAction = CopilotDailyResponse["actions"][number];
type CopilotFilter = "ALL" | "PENDING" | "EXECUTED" | "DISMISSED";

function buildSandboxCopilot(): CopilotDailyResponse {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  return {
    runDate: today,
    actions: [
      {
        id: "sandbox-copilot-1",
        actionType: "EXPIRY_CLEARANCE",
        status: "PENDING",
        dedupeKey: `clearance-${today}`,
        payload: {
          canonicalName: "Amul Taaza Milk 500ml",
          batchNo: "B-204",
          daysLeft: 3,
          discountPercent: 20,
          currentPricePaise: 2800,
          suggestedPricePaise: 2200,
          qtyRemainingBase: 8,
          unitLabel: "pack"
        },
        createdAt: now
      },
      {
        id: "sandbox-copilot-2",
        actionType: "PRICE_ADVISORY",
        status: "PENDING",
        dedupeKey: `price-${today}`,
        payload: {
          canonicalName: "Toor Dal (Loose)",
          currentPricePaise: 14500,
          suggestedPricePaise: 15200,
          lockedCapitalPaise: 58000,
          availableQtyBase: 4,
          unitLabel: "kg",
          reason: "0 sales in 30 days"
        },
        createdAt: now
      },
      {
        id: "sandbox-copilot-3",
        actionType: "RESTOCK_PO",
        status: "PENDING",
        dedupeKey: `restock-${today}`,
        payload: {
          canonicalName: "Sugar / Khaand (Loose)",
          supplierName: "Local Wholesale Mandi",
          suggestedOrderQty: "30 kg",
          estimatedCostPaise: 132000
        },
        createdAt: now
      },
      {
        id: "sandbox-copilot-4",
        actionType: "OVERDUE_UDHAAR",
        status: "PENDING",
        dedupeKey: `udhaar-${today}`,
        payload: {
          displayName: "Ramesh (Gali 3)",
          balancePaise: 125000,
          creditLimitPaise: 200000,
          oldestDueDate: today
        },
        createdAt: now
      }
    ]
  };
}

export function CopilotTab({
  locale,
  shopId,
  isAuthenticated,
  isOnline,
  onDataChanged
}: CopilotTabProps) {
  const labels = getFeatureLabels(locale);
  const [daily, setDaily] = useState<CopilotDailyResponse>(() => buildSandboxCopilot());
  const [filter, setFilter] = useState<CopilotFilter>("ALL");
  const [overridePrices, setOverridePrices] = useState<Record<string, string>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCopilot = useCallback(async () => {
    setErrorMsg(null);
    if (!isAuthenticated || !shopId) {
      setDaily(buildSandboxCopilot());
      return;
    }

    if (!isOnline) {
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetchCopilotDaily();
      setDaily(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      }
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, isOnline, shopId]);

  useEffect(() => {
    void loadCopilot();
  }, [loadCopilot]);

  const handleDecision = async (
    action: CopilotAction,
    decision: "APPROVED" | "DISMISSED"
  ) => {
    setErrorMsg(null);
    setNotice(null);

    let overridePricePaise: number | undefined = undefined;
    if (
      decision === "APPROVED" &&
      (action.actionType === "PRICE_ADVISORY" || action.actionType === "EXPIRY_CLEARANCE")
    ) {
      const rawOverride = overridePrices[action.id]?.trim();
      if (rawOverride) {
        const val = Number(rawOverride);
        if (!Number.isFinite(val) || val <= 0) {
          setErrorMsg(labels.copilot.overrideInvalidError);
          return;
        }
        overridePricePaise = rupeesToPaise(val);
      }
    }

    if (!isAuthenticated || !shopId) {
      setDaily((prev) => ({
        ...prev,
        actions: prev.actions.map((a) =>
          a.id === action.id
            ? {
                ...a,
                status: decision === "APPROVED" ? "EXECUTED" : "DISMISSED",
                resolvedAt: new Date().toISOString()
              }
            : a
        )
      }));
      setNotice(
        decision === "APPROVED"
          ? labels.copilot.approvedSandboxNotice
          : labels.copilot.dismissedSandboxNotice
      );
      return;
    }

    if (!isOnline) {
      setErrorMsg(labels.copilot.connectOnlineNotice);
      return;
    }

    setBusyActionId(action.id);
    try {
      await decideCopilotAction(action.id, {
        decision,
        ...(overridePricePaise !== undefined ? { overridePricePaise } : {})
      });
      await loadCopilot();
      await onDataChanged?.();
      setNotice(
        decision === "APPROVED"
          ? labels.copilot.approvedLiveNotice
          : labels.copilot.dismissedLiveNotice
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : labels.copilot.updateFailedError);
    } finally {
      setBusyActionId(null);
    }
  };

  const filteredActions = useMemo(() => {
    return daily.actions.filter((a) => {
      if (filter === "ALL") return true;
      if (filter === "EXECUTED") {
        return a.status === "EXECUTED" || a.status === "APPROVED";
      }
      return a.status === filter;
    });
  }, [daily.actions, filter]);

  const renderTypeBadge = (type: CopilotAction["actionType"]) => {
    switch (type) {
      case "PRICE_ADVISORY":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">
            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.typePriceAdvisory}
          </span>
        );
      case "EXPIRY_CLEARANCE":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.typeExpiryClearance}
          </span>
        );
      case "RESTOCK_PO":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-bold text-slate-900">
            <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.typeRestockPo}
          </span>
        );
      case "OVERDUE_UDHAAR":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-900">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.typeOverdueUdhaar}
          </span>
        );
    }
  };

  const renderStatusBadge = (status: CopilotAction["status"]) => {
    switch (status) {
      case "EXECUTED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.statusExecuted}
          </span>
        );
      case "APPROVED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.statusApproved}
          </span>
        );
      case "DISMISSED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700">
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.statusDismissed}
          </span>
        );
      case "EXPIRED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700">
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.statusExpired}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {labels.copilot.statusPending}
          </span>
        );
    }
  };

  const pendingCount = useMemo(
    () => daily.actions.filter((a) => a.status === "PENDING").length,
    [daily.actions]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="text-2xl font-extrabold tracking-tight text-stone-950">
              {labels.copilot.title}
            </h2>
          </div>
          <p className="mt-1 text-sm text-stone-600">{labels.copilot.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="vk-mono-num rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-bold text-stone-700">
            {labels.copilot.runDateLabel}: {daily.runDate} · {pendingCount}{" "}
            {labels.copilot.pendingSuffix}
          </span>
          {isAuthenticated ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadCopilot()}
              disabled={isLoading}
              className="min-h-[44px] px-4 text-sm"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {labels.common.refresh}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm font-semibold text-emerald-950">
        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
        <span>{labels.copilot.humanApprovalHint}</span>
      </div>

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Copilot Action Filter">
        {(
          [
            { id: "ALL", label: labels.copilot.filterAll },
            { id: "PENDING", label: labels.copilot.filterPending },
            { id: "EXECUTED", label: labels.copilot.filterExecuted },
            { id: "DISMISSED", label: labels.copilot.filterDismissed }
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`min-h-[42px] cursor-pointer rounded-xl border px-3.5 text-xs font-bold uppercase tracking-wider transition-all active:scale-[0.985] ${
              filter === item.id
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {filteredActions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">
          {labels.copilot.noActions}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredActions.map((action) => {
            const formatted = formatCopilotAction(action, locale);
            const { currentPaise, suggestedPaise } = formatted;
            const supportsPriceOverride =
              action.status === "PENDING" &&
              (action.actionType === "PRICE_ADVISORY" ||
                action.actionType === "EXPIRY_CLEARANCE");
            const isBusy = busyActionId === action.id;

            return (
              <article
                key={action.id}
                className="flex flex-col justify-between space-y-4 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-[0_1px_4px_rgba(28,25,23,0.03)]"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {renderTypeBadge(action.actionType)}
                    {renderStatusBadge(action.status)}
                  </div>

                  <div className="space-y-1">
                    <h3 className="text-base font-bold leading-snug text-stone-950">
                      {formatted.title}
                    </h3>
                    {formatted.subtitle ? (
                      <p className="text-xs font-semibold text-amber-800">{formatted.subtitle}</p>
                    ) : null}
                  </div>

                  {formatted.detailChips.length > 0 ? (
                    <div className="vk-mono-num flex flex-wrap gap-1.5">
                      {formatted.detailChips.map((chip) => (
                        <span
                          key={`${chip.label}-${chip.value}`}
                          className="rounded-lg border border-stone-200 bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-stone-700"
                        >
                          <strong className="text-stone-900">{chip.label}:</strong> {chip.value}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {(currentPaise !== null || suggestedPaise !== null) ? (
                    <div className="vk-mono-num flex flex-wrap gap-4 rounded-xl border border-stone-200/80 bg-[#F7F6F2] px-3.5 py-2.5 text-xs text-stone-700">
                      {currentPaise !== null ? (
                        <span>
                          {labels.copilot.currentLabel}:{" "}
                          <strong className="text-stone-950">
                            ₹{formatPaiseAsRupees(currentPaise)}
                          </strong>
                        </span>
                      ) : null}
                      {suggestedPaise !== null ? (
                        <span>
                          {labels.copilot.suggestedLabel}:{" "}
                          <strong className="text-emerald-700">
                            ₹{formatPaiseAsRupees(suggestedPaise)}
                          </strong>
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {supportsPriceOverride ? (
                    <label className="block max-w-xs space-y-1">
                      <span className="text-xs font-semibold text-stone-700">
                        {labels.copilot.overridePriceLabel}
                      </span>
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        value={overridePrices[action.id] ?? ""}
                        onChange={(e) =>
                          setOverridePrices((prev) => ({
                            ...prev,
                            [action.id]: e.target.value
                          }))
                        }
                        placeholder={
                          suggestedPaise !== null ? formatPaiseAsRupees(suggestedPaise) : "0.00"
                        }
                        className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
                      />
                    </label>
                  ) : null}
                </div>

                {action.status === "PENDING" ? (
                  <div className="flex flex-wrap gap-2 border-t border-stone-100 pt-3">
                    <Button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDecision(action, "APPROVED")}
                      className="min-h-[44px] flex-1 px-4 text-sm"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      {isBusy ? labels.copilot.applying : labels.copilot.approveApply}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleDecision(action, "DISMISSED")}
                      className="min-h-[44px] px-4 text-sm"
                    >
                      <XCircle className="h-4 w-4 text-stone-500" aria-hidden="true" />
                      {labels.copilot.dismiss}
                    </Button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
