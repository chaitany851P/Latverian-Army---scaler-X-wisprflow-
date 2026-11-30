"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  STARTER_CUSTOMERS,
  type BootstrapCustomer,
  type BootstrapProduct,
  type CashRegisterSummary,
  type QueryAskRequest,
  type QueryAskResponse,
  type StorePreset,
  type VoiceQuerySpec
} from "@voicekhata/shared";
import {
  Eye,
  EyeOff,
  Lock,
  MessageSquareText,
  Volume2,
  VolumeX
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, askVoiceQuery } from "../../lib/api-client";
import { getFeatureLabels } from "../../messages/feature-translations";
import { getLocaleConfig, type AppLocale } from "../../messages/translations";
import type { CounterActiveCartBridge } from "../playground/counter-bench.types";

interface QueryResultCardProps {
  bridge: CounterActiveCartBridge;
  locale: AppLocale;
  preset: StorePreset;
  isAuthenticated: boolean;
  isOnline: boolean;
  cachedProducts?: BootstrapProduct[];
  cachedCustomers?: BootstrapCustomer[];
  register?: CashRegisterSummary | null;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function buildFallbackQueryResponse(params: {
  spec: VoiceQuerySpec;
  preset: StorePreset;
  cachedProducts: BootstrapProduct[];
  cachedCustomers: BootstrapCustomer[];
  register: CashRegisterSummary | null;
  isAuthenticated: boolean;
}): QueryAskResponse {
  const { spec, preset, cachedProducts, cachedCustomers, register, isAuthenticated } = params;

  switch (spec.queryId) {
    case "EOD_CASH_SUMMARY": {
      const expected = register?.expectedCashPaise ?? 100000;
      const upi = register?.upiTotalPaise ?? 0;
      return {
        queryId: "EOD_CASH_SUMMARY",
        title: "Expected Galla Cash & UPI Summary",
        summaryText: `Expected cash in drawer is ₹${formatPaiseAsRupees(expected)} and UPI total is ₹${formatPaiseAsRupees(upi)}.`,
        suppressTts: true,
        totalPaise: expected,
        rows: [
          { metric: "Opening Float", amount: `₹${formatPaiseAsRupees(register?.openingFloatPaise ?? 100000)}` },
          { metric: "Expected Cash", amount: `₹${formatPaiseAsRupees(expected)}` },
          { metric: "UPI Total", amount: `₹${formatPaiseAsRupees(upi)}` }
        ]
      };
    }
    case "CUSTOMER_BALANCE": {
      const q = (spec.customerQuery ?? "").toLowerCase();
      const matched =
        cachedCustomers.find(
          (c) =>
            c.id === spec.customerId ||
            (q &&
              (c.displayName.toLowerCase().includes(q) ||
                c.aliases.some((a) => a.toLowerCase().includes(q))))
        ) ??
        STARTER_CUSTOMERS.find(
          (c) =>
            c.customerId === spec.customerId ||
            (q &&
              (c.displayName.toLowerCase().includes(q) ||
                c.aliases.some((a) => a.toLowerCase().includes(q))))
        );

      if (!matched) {
        return {
          queryId: "CUSTOMER_BALANCE",
          title: "Customer Udhaar Balance",
          summaryText: isAuthenticated
            ? "No matching customer found in offline cache."
            : "Customer not matched in Local Sandbox.",
          suppressTts: false,
          rows: []
        };
      }

      const bal = "balancePaise" in matched ? matched.balancePaise : matched.previousBalancePaise;
      const isRed = matched.riskTier === "RED";
      return {
        queryId: "CUSTOMER_BALANCE",
        title: `${matched.displayName} · Khata Balance`,
        summaryText: `${matched.displayName} owes ₹${formatPaiseAsRupees(bal)} (${matched.riskTier} tier).`,
        suppressTts: isRed,
        totalPaise: bal,
        rows: [
          {
            customer: matched.displayName,
            balance: `₹${formatPaiseAsRupees(bal)}`,
            riskTier: matched.riskTier
          }
        ]
      };
    }
    case "EXPIRY_AT_RISK": {
      return {
        queryId: "EXPIRY_AT_RISK",
        title: "Near-Expiry FEFO Batches",
        summaryText: isAuthenticated
          ? "Connect online to inspect live batch expiry dates from Postgres."
          : "Open the Inventory tab to inspect near-expiry FEFO batches.",
        suppressTts: false,
        rows: []
      };
    }
    case "DEAD_STOCK_CAPITAL": {
      const fallbackCapital =
        cachedProducts.length > 0
          ? cachedProducts.reduce(
              (sum, p) =>
                sum +
                Math.round((Math.max(0, p.availableQtyBase) * p.costPricePaise) / Math.max(1, p.sellUnitBaseQty)),
              0
            )
          : getCatalogForPreset(preset)[0]?.sellPricePaise ?? 0;
      return {
        queryId: "DEAD_STOCK_CAPITAL",
        title: "Dead Stock Capital Lockup",
        summaryText: `Estimated locked inventory capital (cached): ₹${formatPaiseAsRupees(fallbackCapital)}.`,
        suppressTts: true,
        totalPaise: fallbackCapital,
        rows: []
      };
    }
    case "COST_MARGIN_WHISPER": {
      const q = (spec.productQuery ?? "").toLowerCase();
      const prod = cachedProducts.find(
        (p) =>
          p.id === spec.productId ||
          (q &&
            (p.canonicalName.toLowerCase().includes(q) ||
              p.aliases.some((a) => a.toLowerCase().includes(q))))
      );
      if (prod) {
        const marginPaise = prod.sellPricePaise - prod.costPricePaise;
        return {
          queryId: "COST_MARGIN_WHISPER",
          title: `${prod.canonicalName} · Cost & Margin`,
          summaryText: `Wholesale cost ₹${formatPaiseAsRupees(prod.costPricePaise)}, Sell ₹${formatPaiseAsRupees(prod.sellPricePaise)}, Margin ₹${formatPaiseAsRupees(marginPaise)} per ${prod.sellUnitName}.`,
          suppressTts: true,
          totalPaise: prod.costPricePaise,
          rows: [
            {
              item: prod.canonicalName,
              cost: `₹${formatPaiseAsRupees(prod.costPricePaise)}`,
              sell: `₹${formatPaiseAsRupees(prod.sellPricePaise)}`,
              margin: `₹${formatPaiseAsRupees(marginPaise)}`
            }
          ]
        };
      }
      const seedCatalog = getCatalogForPreset(preset);
      const seed =
        (q
          ? seedCatalog.find(
              (item) =>
                item.canonicalName.toLowerCase().includes(q) ||
                item.aliases.some((alias) => alias.toLowerCase().includes(q))
            )
          : undefined) ?? seedCatalog[0];
      return {
        queryId: "COST_MARGIN_WHISPER",
        title: "Private Cost & Margin Whisper",
        summaryText: seed
          ? `${seed.canonicalName}: Retail ₹${formatPaiseAsRupees(seed.sellPricePaise)} / ${seed.unitLabel} (Sign in for exact wholesale cost).`
          : "Sign in to view live wholesale purchase cost and margin.",
        suppressTts: true,
        rows: []
      };
    }
  }
}

export function QueryResultCard({
  bridge,
  locale,
  preset,
  isAuthenticated,
  isOnline,
  cachedProducts = [],
  cachedCustomers = [],
  register = null
}: QueryResultCardProps) {
  const labels = getFeatureLabels(locale);
  const localeCfg = getLocaleConfig(locale);
  const parsed = bridge.parsed;
  const spec = parsed?.draft.intent === "QUERY" ? parsed.draft.querySpec : undefined;

  const [result, setResult] = useState<QueryAskResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const lastFetchedSignatureRef = useRef<string | null>(null);

  const cacheEpoch = !isAuthenticated || !isOnline ? cachedProducts.length + cachedCustomers.length : 0;
  const signature = spec
    ? JSON.stringify({
        spec,
        locale,
        transcript: bridge.transcript,
        auth: isAuthenticated,
        online: isOnline,
        cacheEpoch
      })
    : null;

  useEffect(() => {
    if (!spec || !signature) {
      lastFetchedSignatureRef.current = null;
      setResult(null);
      setErrorMsg(null);
      setRevealed(false);
      return;
    }

    if (lastFetchedSignatureRef.current === signature) {
      return;
    }
    lastFetchedSignatureRef.current = signature;
    setRevealed(false);
    setErrorMsg(null);

    if (!isOnline) {
      if (isAuthenticated) {
        setResult(null);
        setErrorMsg("Offline: reconnect to query your live store database.");
        return;
      }
      setResult(
        buildFallbackQueryResponse({
          spec,
          preset,
          cachedProducts,
          cachedCustomers,
          register,
          isAuthenticated
        })
      );
      return;
    }

    if (!isAuthenticated) {
      setResult(
        buildFallbackQueryResponse({
          spec,
          preset,
          cachedProducts,
          cachedCustomers,
          register,
          isAuthenticated
        })
      );
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    const requestBody: QueryAskRequest = {
      queryId: spec.queryId,
      ...(spec.customerId && UUID_REGEX.test(spec.customerId)
        ? { customerId: spec.customerId }
        : {}),
      ...(spec.customerQuery ? { customerQuery: spec.customerQuery } : {}),
      ...(spec.productId && UUID_REGEX.test(spec.productId)
        ? { productId: spec.productId }
        : {}),
      ...(spec.productQuery ? { productQuery: spec.productQuery } : {})
    };

    void askVoiceQuery(requestBody, locale)
      .then((res) => {
        if (!cancelled) {
          setResult(res);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
          return;
        }
        if (isAuthenticated) {
          setResult(null);
          setErrorMsg(err instanceof Error ? err.message : "Failed to load live query result.");
          return;
        }
        setResult(
          buildFallbackQueryResponse({
            spec,
            preset,
            cachedProducts,
            cachedCustomers,
            register,
            isAuthenticated
          })
        );
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    cachedCustomers,
    cachedProducts,
    isAuthenticated,
    isOnline,
    preset,
    register,
    signature,
    spec
  ]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [signature]);

  if (!spec) {
    return null;
  }

  const handleSpeakAnswer = () => {
    // Hard privacy guardrail: NEVER invoke speechSynthesis when suppressTts is true
    if (!result || result.suppressTts) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(result.summaryText);
    utterance.lang = localeCfg.speechLang;
    window.speechSynthesis.speak(utterance);
  };

  const isVeiled = Boolean(result?.suppressTts && !revealed);

  return (
    <div className="space-y-3 rounded-xl border border-stone-200 bg-[#FAF9F6] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquareText className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <h3 className="text-sm font-bold text-stone-950">
            {result?.title ?? labels.counter.queryCardTitle}
          </h3>
        </div>

        {result?.suppressTts ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-900">
            <Lock className="h-3 w-3" aria-hidden="true" />
            {labels.counter.privacyVeilLabel}
          </span>
        ) : null}
      </div>

      {isLoading ? (
        <p className="text-sm text-stone-600">{labels.counter.checkingLedger}</p>
      ) : null}

      {errorMsg ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
          {errorMsg}
        </p>
      ) : null}

      {result ? (
        <div className="space-y-2.5">
          {result.totalPaise !== undefined ? (
            <div className="rounded-xl border border-stone-200 bg-white px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                {labels.common.totalAmount}
              </p>
              <p className="vk-mono-num mt-0.5 text-2xl font-extrabold text-stone-950">
                {isVeiled ? "₹ ••••" : `₹${formatPaiseAsRupees(result.totalPaise)}`}
              </p>
            </div>
          ) : null}

          <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-800">
            {isVeiled ? labels.counter.privateHiddenHint : result.summaryText}
          </div>

          {result.rows.length > 0 && !isVeiled ? (
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">
              {result.rows.map((row, idx) => (
                <div
                  key={idx}
                  className="vk-mono-num flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs"
                >
                  {Object.entries(row).map(([k, v]) => (
                    <span key={k} className="text-stone-600">
                      <strong className="capitalize text-stone-900">{k}:</strong>{" "}
                      {v === null ? "-" : String(v)}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            {result.suppressTts ? (
              <>
                <Button
                  type="button"
                  variant={revealed ? "outline" : "ink"}
                  onClick={() => setRevealed((prev) => !prev)}
                  className="min-h-[44px] px-4 text-sm"
                >
                  {revealed ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                  {revealed
                    ? labels.counter.hidePrivateAnswer
                    : labels.counter.showPrivateAnswer}
                </Button>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800">
                  <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {labels.counter.audioSuppressedHint}
                </span>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={handleSpeakAnswer}
                className="min-h-[44px] px-4 text-sm"
              >
                <Volume2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                {labels.counter.speakAnswer}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
