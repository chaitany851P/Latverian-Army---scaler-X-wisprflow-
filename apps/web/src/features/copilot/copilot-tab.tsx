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
          title: "20% Clearance on Amul Taaza 500ml (Batch B-204 expires in 3 days)",
          productName: "Amul Taaza Milk 500ml",
          currentPricePaise: 2800,
          suggestedPricePaise: 2200,
          qtyRemainingBase: 8
        },
        createdAt: now
      },
      {
        id: "sandbox-copilot-2",
        actionType: "PRICE_ADVISORY",
        status: "PENDING",
        dedupeKey: `price-${today}`,
        payload: {
          title: "Toor Dal wholesale cost rose +₹8/kg — review shelf MRP",
          productName: "Toor Dal (Loose)",
          currentPricePaise: 14500,
          suggestedPricePaise: 15200
        },
        createdAt: now
      },
      {
        id: "sandbox-copilot-3",
        actionType: "RESTOCK_PO",
        status: "PENDING",
        dedupeKey: `restock-${today}`,
        payload: {
          title: "Low stock velocity alert: Sugar / Khaand below 3-day cover",
          productName: "Sugar / Khaand (Loose)",
          suggestedOrderQty: "30 kg"
        },
        createdAt: now
      },
      {
        id: "sandbox-copilot-4",
        actionType: "OVERDUE_UDHAAR",
        status: "PENDING",
        dedupeKey: `udhaar-${today}`,
        payload: {
          title: "Ramesh (Gali 3) overdue ₹1,250 beyond monthly billing cycle",
          customerName: "Ramesh (Gali 3)",
          overduePaise: 125000
        },
        createdAt: now
      }
    ]
  };
}

function readPayloadString(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const val = payload[k];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function readPayloadPaise(payload: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const val = payload[k];
    if (typeof val === "number" && Number.isFinite(val)) {
      return Math.round(val);
    }
  }
  return null;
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
          setErrorMsg("Override price must be greater than ₹0.00.");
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
          ? "Approved & applied in Local Sandbox."
          : "Dismissed in Local Sandbox."
      );
      return;
    }

    if (!isOnline) {
      setErrorMsg("Connect online to approve or dismiss Morning Copilot advisories.");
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
          ? "Advisory approved and applied cleanly."
          : "Advisory dismissed."
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update copilot action.");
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
            PRICE ADVISORY
          </span>
        );
      case "EXPIRY_CLEARANCE":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            EXPIRY CLEARANCE
          </span>
        );
      case "RESTOCK_PO":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-bold text-slate-900">
            <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            RESTOCK PO
          </span>
        );
      case "OVERDUE_UDHAAR":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-900">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            OVERDUE UDHAAR
          </span>
        );
    }
  };

  const renderStatusBadge = (status: CopilotAction["status"]) => {
    switch (status) {
      case "EXECUTED":
      case "APPROVED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            {status}
          </span>
        );
      case "DISMISSED":
      case "EXPIRED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700">
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {status}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            PENDING
          </span>
        );
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <h2 className="text-xl font-bold text-slate-900">{labels.copilot.title}</h2>
          </div>
          <p className="text-base text-slate-600">{labels.copilot.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 tabular-nums">
            {labels.copilot.runDateLabel}: {daily.runDate}
          </span>
          {isAuthenticated ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadCopilot()}
              disabled={isLoading}
              className="min-h-[48px] px-4 text-sm"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
        <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
        <span>{labels.copilot.humanApprovalHint}</span>
      </div>

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base font-medium text-emerald-900">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-base font-medium text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Copilot Action Filter">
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
            className={`min-h-[48px] rounded-xl border px-4 text-sm font-semibold transition-colors ${
              filter === item.id
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {filteredActions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-base text-slate-600">
          {labels.copilot.noActions}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredActions.map((action) => {
            const title =
              readPayloadString(action.payload, ["title", "summary", "message", "productName", "customerName"]) ??
              `${action.actionType} (${action.dedupeKey})`;
            const currentPaise = readPayloadPaise(action.payload, [
              "currentPricePaise",
              "sellPricePaise",
              "overduePaise"
            ]);
            const suggestedPaise = readPayloadPaise(action.payload, [
              "suggestedPricePaise",
              "newPricePaise",
              "clearancePricePaise"
            ]);
            const supportsPriceOverride =
              action.status === "PENDING" &&
              (action.actionType === "PRICE_ADVISORY" ||
                action.actionType === "EXPIRY_CLEARANCE");
            const isBusy = busyActionId === action.id;

            return (
              <article
                key={action.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {renderTypeBadge(action.actionType)}
                  {renderStatusBadge(action.status)}
                </div>

                <h3 className="text-lg font-bold text-slate-900">{title}</h3>

                <div className="flex flex-wrap gap-4 text-sm text-slate-700 tabular-nums">
                  {currentPaise !== null ? (
                    <span>
                      Current:{" "}
                      <strong className="text-slate-900">
                        ₹{formatPaiseAsRupees(currentPaise)}
                      </strong>
                    </span>
                  ) : null}
                  {suggestedPaise !== null ? (
                    <span>
                      Suggested:{" "}
                      <strong className="text-emerald-800">
                        ₹{formatPaiseAsRupees(suggestedPaise)}
                      </strong>
                    </span>
                  ) : null}
                </div>

                {supportsPriceOverride ? (
                  <label className="block max-w-xs space-y-1">
                    <span className="text-sm font-medium text-slate-700">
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
                      className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
                    />
                  </label>
                ) : null}

                {action.status === "PENDING" ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDecision(action, "APPROVED")}
                      className="min-h-[48px] px-5 text-base"
                    >
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      {isBusy ? "Applying..." : labels.copilot.approveApply}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleDecision(action, "DISMISSED")}
                      className="min-h-[48px] px-5 text-base"
                    >
                      <XCircle className="h-5 w-5 text-slate-600" aria-hidden="true" />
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
