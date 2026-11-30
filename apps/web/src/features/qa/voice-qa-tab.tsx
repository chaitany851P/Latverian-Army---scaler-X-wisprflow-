"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  parseSandboxUtterance,
  STARTER_CUSTOMERS,
  type BootstrapCustomer,
  type BootstrapProduct,
  type CashRegisterSummary,
  type QueryAskRequest,
  type QueryAskResponse,
  type QueryId,
  type StorePreset,
  type VoiceQuerySpec
} from "@voicekhata/shared";
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Lock,
  MessageSquareText,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  VolumeX
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, askVoiceQuery, getAuthSession } from "../../lib/api-client";
import { getSpeechRecognitionConstructor, type BrowserSpeechRecognition } from "../../lib/speech";
import { getFeatureLabels } from "../../messages/feature-translations";
import { getLocaleConfig, type AppLocale } from "../../messages/translations";

interface VoiceQaTabProps {
  locale: AppLocale;
  preset: StorePreset;
  isAuthenticated: boolean;
  isOnline: boolean;
  cachedProducts: BootstrapProduct[];
  cachedCustomers: BootstrapCustomer[];
  register: CashRegisterSummary | null;
}

const API_URL = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const QUERY_IDS: QueryId[] = [
  "EOD_CASH_SUMMARY",
  "CUSTOMER_BALANCE",
  "EXPIRY_AT_RISK",
  "DEAD_STOCK_CAPITAL",
  "COST_MARGIN_WHISPER"
];

interface QaHistoryEntry {
  id: string;
  question: string;
  spec: VoiceQuerySpec;
  response: QueryAskResponse;
  askedAtIso: string;
}

function buildFallbackAnswer(params: {
  spec: VoiceQuerySpec;
  preset: StorePreset;
  cachedProducts: BootstrapProduct[];
  cachedCustomers: BootstrapCustomer[];
  register: CashRegisterSummary | null;
  labels: ReturnType<typeof getFeatureLabels>;
}): QueryAskResponse {
  const { spec, preset, cachedProducts, cachedCustomers, register, labels } = params;
  const presetMeta = labels.qa.presets[spec.queryId];

  switch (spec.queryId) {
    case "EOD_CASH_SUMMARY": {
      const expected = register?.expectedCashPaise ?? 100000;
      const upi = register?.upiTotalPaise ?? 0;
      return {
        queryId: "EOD_CASH_SUMMARY",
        title: presetMeta.label,
        summaryText: `${labels.galla.expectedCash}: ₹${formatPaiseAsRupees(expected)} · ${labels.galla.upiTotal}: ₹${formatPaiseAsRupees(upi)}.`,
        suppressTts: true,
        totalPaise: expected,
        rows: [
          {
            [labels.galla.openingFloat]: `₹${formatPaiseAsRupees(register?.openingFloatPaise ?? 100000)}`,
            [labels.galla.expectedCash]: `₹${formatPaiseAsRupees(expected)}`,
            [labels.galla.upiTotal]: `₹${formatPaiseAsRupees(upi)}`
          }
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
        ) ??
        cachedCustomers[0] ??
        STARTER_CUSTOMERS[0];

      if (!matched) {
        return {
          queryId: "CUSTOMER_BALANCE",
          title: presetMeta.label,
          summaryText: labels.khata.noCustomers,
          suppressTts: false,
          rows: []
        };
      }

      const bal = "balancePaise" in matched ? matched.balancePaise : matched.previousBalancePaise;
      const isRed = matched.riskTier === "RED";
      return {
        queryId: "CUSTOMER_BALANCE",
        title: `${matched.displayName} · ${presetMeta.label}`,
        summaryText: `${matched.displayName}: ₹${formatPaiseAsRupees(bal)} (${matched.riskTier})`,
        suppressTts: isRed,
        totalPaise: bal,
        rows: [
          {
            [labels.counter.customerLabel]: matched.displayName,
            [labels.khata.balancePrefix]: `₹${formatPaiseAsRupees(bal)}`,
            Risk: matched.riskTier
          }
        ]
      };
    }
    case "EXPIRY_AT_RISK": {
      const samplePack =
        cachedProducts.find((p) => p.skuType === "packed") ??
        getCatalogForPreset(preset).find((s) => s.skuType === "packed");
      const itemName = samplePack?.canonicalName ?? "Packed Item";
      return {
        queryId: "EXPIRY_AT_RISK",
        title: presetMeta.label,
        summaryText: `${itemName} — Batch B-204 (3 ${labels.common.daysShort} ${labels.inventory.leftSuffix})`,
        suppressTts: false,
        rows: [
          {
            [labels.counter.itemCol]: itemName,
            Batch: "B-204",
            Status: `3 ${labels.common.daysShort} ${labels.inventory.leftSuffix}`
          }
        ]
      };
    }
    case "DEAD_STOCK_CAPITAL": {
      const sampleItem = cachedProducts[2] ?? getCatalogForPreset(preset)[2];
      return {
        queryId: "DEAD_STOCK_CAPITAL",
        title: presetMeta.label,
        summaryText: `${sampleItem?.canonicalName ?? "Chana Dal"} — ₹576.00 (${labels.inventory.lockedSuffix})`,
        suppressTts: true,
        totalPaise: 57600,
        rows: sampleItem
          ? [
              {
                [labels.counter.itemCol]: sampleItem.canonicalName,
                [labels.inventory.totalLockedCapital]: "₹576.00"
              }
            ]
          : []
      };
    }
    case "COST_MARGIN_WHISPER": {
      const q = (spec.productQuery ?? "").toLowerCase();
      const prod =
        (q
          ? cachedProducts.find(
              (p) =>
                p.id === spec.productId ||
                p.canonicalName.toLowerCase().includes(q) ||
                p.aliases.some((a) => a.toLowerCase().includes(q))
            )
          : undefined) ?? cachedProducts[0];

      if (prod) {
        const marginPaise = prod.sellPricePaise - prod.costPricePaise;
        return {
          queryId: "COST_MARGIN_WHISPER",
          title: `${prod.canonicalName} · ${presetMeta.label}`,
          summaryText: `₹${formatPaiseAsRupees(prod.costPricePaise)} → MRP ₹${formatPaiseAsRupees(prod.sellPricePaise)} (+₹${formatPaiseAsRupees(marginPaise)} / ${prod.sellUnitName})`,
          suppressTts: true,
          totalPaise: prod.costPricePaise,
          rows: [
            {
              [labels.counter.itemCol]: prod.canonicalName,
              Cost: `₹${formatPaiseAsRupees(prod.costPricePaise)}`,
              MRP: `₹${formatPaiseAsRupees(prod.sellPricePaise)}`,
              Margin: `₹${formatPaiseAsRupees(marginPaise)}`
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
                item.aliases.some((a) => a.toLowerCase().includes(q))
            )
          : undefined) ?? seedCatalog[0];
      return {
        queryId: "COST_MARGIN_WHISPER",
        title: `${seed?.canonicalName ?? ""} · ${presetMeta.label}`,
        summaryText: seed
          ? `${seed.canonicalName}: MRP ₹${formatPaiseAsRupees(seed.sellPricePaise)} / ${seed.unitLabel}`
          : presetMeta.hint,
        suppressTts: true,
        ...(seed ? { totalPaise: seed.sellPricePaise } : {}),
        rows: seed
          ? [
              {
                [labels.counter.itemCol]: seed.canonicalName,
                MRP: `₹${formatPaiseAsRupees(seed.sellPricePaise)} / ${seed.unitLabel}`
              }
            ]
          : []
      };
    }
  }
}

export function VoiceQaTab({
  locale,
  preset,
  isAuthenticated,
  isOnline,
  cachedProducts,
  cachedCustomers,
  register
}: VoiceQaTabProps) {
  const labels = getFeatureLabels(locale);
  const localeCfg = getLocaleConfig(locale);

  const [questionText, setQuestionText] = useState(
    labels.qa.presets.EOD_CASH_SUMMARY.samplePrompt
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [activeSpec, setActiveSpec] = useState<VoiceQuerySpec>({
    queryId: "EOD_CASH_SUMMARY"
  });
  const [result, setResult] = useState<QueryAskResponse | null>(null);
  const [history, setHistory] = useState<QaHistoryEntry[]>([]);
  const [privacyMaskMode, setPrivacyMaskMode] = useState(false);
  const [revealed, setRevealed] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Voice recording state
  const [isListening, setIsListening] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speechStatus, setSpeechStatus] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const analyserIntervalRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  const eqHeights = [30, 56, 78, 44, 92, 66, 98, 52, 82, 42, 64, 36];

  const customerOptions = useMemo(() => {
    if (cachedCustomers.length > 0 || isAuthenticated) {
      return cachedCustomers.map((c) => ({ id: c.id, label: c.displayName }));
    }
    return STARTER_CUSTOMERS.map((c) => ({ id: c.customerId, label: c.displayName }));
  }, [cachedCustomers, isAuthenticated]);

  const productOptions = useMemo(() => {
    if (cachedProducts.length > 0 || isAuthenticated) {
      return cachedProducts.map((p) => ({ id: p.id, label: p.canonicalName }));
    }
    return getCatalogForPreset(preset).map((s) => ({ id: s.skuId, label: s.canonicalName }));
  }, [cachedProducts, isAuthenticated, preset]);

  const executeQuery = useCallback(
    async (spec: VoiceQuerySpec, rawQuestion: string) => {
      setErrorMsg(null);
      setRevealed(!privacyMaskMode);
      setActiveSpec(spec);
      setIsLoading(true);

      let resolvedResponse: QueryAskResponse | null = null;
      try {
        if (isAuthenticated && isOnline) {
          const req: QueryAskRequest = {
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
          try {
            resolvedResponse = await askVoiceQuery(req, locale);
          } catch (err) {
            if (err instanceof ApiError) {
              setErrorMsg(err.message);
            }
          }
        }

        if (!resolvedResponse && isAuthenticated) {
          if (!isOnline) {
            setErrorMsg("Offline: reconnect to query your live store database.");
          }
          if (isMountedRef.current) {
            setResult(null);
          }
          return;
        }

        const finalResponse: QueryAskResponse =
          resolvedResponse ??
          buildFallbackAnswer({
            spec,
            preset,
            cachedProducts,
            cachedCustomers,
            register,
            labels
          });

        if (!isMountedRef.current) return;
        setResult(finalResponse);
        const entryKey = `${spec.queryId}::${spec.customerId ?? spec.customerQuery ?? ""}::${spec.productId ?? spec.productQuery ?? ""}`;
        setHistory((prev) => {
          const nextEntry: QaHistoryEntry = {
            id: entryKey,
            question: rawQuestion || labels.qa.presets[spec.queryId].label,
            spec,
            response: finalResponse,
            askedAtIso: new Date().toISOString()
          };
          return [nextEntry, ...prev.filter((item) => item.id !== entryKey)].slice(0, 8);
        });
      } finally {
        if (isMountedRef.current) {
          setIsLoading(false);
        }
      }
    },
    [
      cachedCustomers,
      cachedProducts,
      isAuthenticated,
      isOnline,
      labels,
      preset,
      privacyMaskMode,
      register
    ]
  );

  // Initial default query on mount so right pane is immediately rich
  const hasBootstrappedRef = useRef(false);
  useEffect(() => {
    if (!hasBootstrappedRef.current) {
      hasBootstrappedRef.current = true;
      void executeQuery(
        { queryId: "EOD_CASH_SUMMARY" },
        labels.qa.presets.EOD_CASH_SUMMARY.samplePrompt
      );
    }
  }, [executeQuery, labels.qa.presets.EOD_CASH_SUMMARY.samplePrompt]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      recognitionRef.current?.stop();
      if (analyserIntervalRef.current) window.clearInterval(analyserIntervalRef.current);
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleAskText = useCallback(
    async (textInput: string) => {
      const cleaned = textInput.trim();
      if (!cleaned) return;
      const parsed = parseSandboxUtterance(cleaned, preset, undefined, {
        catalog:
          cachedProducts.length > 0
            ? cachedProducts.map((p) => ({
                skuId: p.id,
                canonicalName: p.canonicalName,
                aliases: p.aliases,
                presets: [preset],
                skuType: p.skuType,
                unitLabel: p.sellUnitName,
                baseMultiplier: p.sellUnitBaseQty,
                sellPricePaise: p.sellPricePaise,
                gstPercent: Math.round(p.gstRateBps / 100),
                isMrpInclusive: p.isMrpInclusive
              }))
            : getCatalogForPreset(preset),
        customers:
          cachedCustomers.length > 0
            ? cachedCustomers.map((c) => ({
                customerId: c.id,
                displayName: c.displayName,
                aliases: c.aliases,
                previousBalancePaise: c.balancePaise,
                riskTier: c.riskTier
              }))
            : STARTER_CUSTOMERS
      });

      const inferFallbackQueryId = (qText: string): QueryId => {
        const lower = qText.toLowerCase();
        if (/उधार|बाकी|बकाया|udhaar|udhar|baaki|due|ledger|khata|balance|credit/.test(lower)) {
          return "CUSTOMER_BALANCE";
        }
        if (/एक्सपायर|खराब|बैच|expir|fefo|batch|spoil/.test(lower)) {
          return "EXPIRY_AT_RISK";
        }
        if (/डेड|फंसा|बिना बिका|dead|unsold|slow|locked|capital/.test(lower)) {
          return "DEAD_STOCK_CAPITAL";
        }
        if (/खरीद|लागत|मुनाफा|मुनाफ़ा|भाव|cost|margin|profit|mrp|rate|padta/.test(lower)) {
          return "COST_MARGIN_WHISPER";
        }
        if (/गल्ला|नकद|कैश|cash|galla|eod|drawer/.test(lower)) {
          return "EOD_CASH_SUMMARY";
        }
        if (selectedCustomerId && !selectedProductId) return "CUSTOMER_BALANCE";
        if (selectedProductId && !selectedCustomerId) return "COST_MARGIN_WHISPER";
        return activeSpec.queryId;
      };

      const resolvedSpec: VoiceQuerySpec =
        parsed.draft.intent === "QUERY" && parsed.draft.querySpec
          ? {
              ...parsed.draft.querySpec,
              ...(selectedCustomerId && !parsed.draft.querySpec.customerId
                ? {
                    customerId: selectedCustomerId,
                    customerQuery:
                      customerOptions.find((c) => c.id === selectedCustomerId)?.label ?? cleaned
                  }
                : {}),
              ...(selectedProductId && !parsed.draft.querySpec.productId
                ? {
                    productId: selectedProductId,
                    productQuery:
                      productOptions.find((p) => p.id === selectedProductId)?.label ?? cleaned
                  }
                : {})
            }
          : {
              queryId: inferFallbackQueryId(cleaned),
              ...(selectedCustomerId
                ? {
                    customerId: selectedCustomerId,
                    customerQuery:
                      customerOptions.find((c) => c.id === selectedCustomerId)?.label ?? cleaned
                  }
                : {}),
              ...(selectedProductId
                ? {
                    productId: selectedProductId,
                    productQuery:
                      productOptions.find((p) => p.id === selectedProductId)?.label ?? cleaned
                  }
                : {})
            };

      await executeQuery(resolvedSpec, cleaned);
    },
    [
      activeSpec.queryId,
      cachedCustomers,
      cachedProducts,
      customerOptions,
      executeQuery,
      preset,
      productOptions,
      selectedCustomerId,
      selectedProductId
    ]
  );

  const stopRecording = useCallback(() => {
    setIsListening(false);
    setMicLevel(0);
    if (analyserIntervalRef.current) {
      window.clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    recognitionRef.current?.stop();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const toggleMic = useCallback(async () => {
    if (isListening) {
      stopRecording();
      return;
    }

    setSpeechStatus(null);
    const SpeechRec = getSpeechRecognitionConstructor();

    if (SpeechRec && typeof navigator !== "undefined" && !navigator.mediaDevices?.getUserMedia) {
      const rec = new SpeechRec();
      rec.lang = localeCfg.speechLang;
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        const transcript = last?.[0]?.transcript ?? "";
        setQuestionText(transcript);
        if (last?.isFinal) {
          void handleAskText(transcript);
        }
      };
      rec.onend = () => setIsListening(false);
      rec.onerror = () => setIsListening(false);
      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      analyserIntervalRef.current = window.setInterval(() => {
        analyser.getByteFrequencyData(dataArray);
        const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
        setMicLevel(Math.min(100, Math.round((avg / 128) * 100)));
      }, 100);

      if (typeof MediaRecorder !== "undefined") {
        audioChunksRef.current = [];
        const recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
        };
        recorder.onstop = async () => {
          void audioCtx.close();
          if (audioChunksRef.current.length > 0) {
            const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
            const fd = new FormData();
            fd.append("audio", blob, "question.webm");
            fd.append("languageCode", localeCfg.speechLang);
            fd.append("preset", preset);
            const tok = getAuthSession()?.token;
            try {
              const res = await fetch(`${API_URL}/api/v1/voice/parse`, {
                method: "POST",
                ...(tok ? { headers: { Authorization: `Bearer ${tok}` } } : {}),
                body: fd
              });
              if (res.ok) {
                const json = (await res.json()) as {
                  transcript?: string;
                  draft?: { intent?: string; querySpec?: VoiceQuerySpec };
                  querySpec?: VoiceQuerySpec;
                  intent?: string;
                };
                if (json.transcript) {
                  setQuestionText(json.transcript);
                }
                const resolvedSpec = json.draft?.querySpec ?? json.querySpec;
                const resolvedIntent = json.draft?.intent ?? json.intent;
                if (resolvedIntent === "QUERY" && resolvedSpec) {
                  await executeQuery(resolvedSpec, json.transcript ?? questionText);
                  return;
                }
                if (json.transcript) {
                  await handleAskText(json.transcript);
                  return;
                }
              }
            } catch {
              // Browser fallback below if API unreachable
            }
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start();
      }

      if (SpeechRec && typeof MediaRecorder === "undefined") {
        const rec = new SpeechRec();
        rec.lang = localeCfg.speechLang;
        rec.continuous = false;
        rec.interimResults = true;
        rec.onresult = (event) => {
          const last = event.results[event.results.length - 1];
          const transcript = last?.[0]?.transcript ?? "";
          setQuestionText(transcript);
          if (last?.isFinal) {
            void handleAskText(transcript);
          }
        };
        rec.onend = () => stopRecording();
        recognitionRef.current = rec;
        rec.start();
      }
      setIsListening(true);
    } catch {
      setSpeechStatus("Mic access denied or unavailable.");
      setIsListening(false);
    }
  }, [
    executeQuery,
    handleAskText,
    isListening,
    locale,
    localeCfg.speechLang,
    preset,
    questionText,
    stopRecording
  ]);

  const handleSubmitForm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await handleAskText(questionText);
  };

  const handlePresetClick = async (queryId: QueryId) => {
    const presetInfo = labels.qa.presets[queryId];
    setQuestionText(presetInfo.samplePrompt);
    const chosenCustomer = selectedCustomerId
      ? customerOptions.find((c) => c.id === selectedCustomerId)
      : undefined;
    const chosenProduct = selectedProductId
      ? productOptions.find((p) => p.id === selectedProductId)
      : undefined;
      const fallbackCustomerQuery = !isAuthenticated ? "Ramesh" : undefined;
    const fallbackProductQuery = !isAuthenticated ? "Chawal" : undefined;
    const spec: VoiceQuerySpec = {
      queryId,
      ...(queryId === "CUSTOMER_BALANCE" && chosenCustomer
        ? { customerId: chosenCustomer.id, customerQuery: chosenCustomer.label }
        : queryId === "CUSTOMER_BALANCE" && fallbackCustomerQuery
          ? { customerQuery: fallbackCustomerQuery }
          : {}),
      ...(queryId === "COST_MARGIN_WHISPER" && chosenProduct
        ? { productId: chosenProduct.id, productQuery: chosenProduct.label }
        : queryId === "COST_MARGIN_WHISPER" && fallbackProductQuery
          ? { productQuery: fallbackProductQuery }
          : {})
    };
    await executeQuery(spec, presetInfo.samplePrompt);
  };

  const handleSpeakAnswer = () => {
    if (!result || result.suppressTts) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(result.summaryText);
    utterance.lang = localeCfg.speechLang;
    window.speechSynthesis.speak(utterance);
  };

  const isVeiled = Boolean(result?.suppressTts && !revealed);

  return (
    <main className="px-4 py-6 sm:px-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-800">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {labels.qa.badge}
          </span>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-stone-950">
            {labels.qa.title}
          </h2>
          <p className="mt-0.5 text-sm text-stone-600">{labels.qa.subtitle}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* LEFT PANE: Voice Console + 5 Quick-Ask Question Presets */}
        <div className="space-y-5 lg:col-span-5">
          <section className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-[0_2px_12px_-4px_rgba(28,25,23,0.06)]">
            <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 bg-[#FAF9F6] px-4 py-3">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex h-2.5 w-2.5 rounded-full ${
                    isListening
                      ? "bg-red-600 animate-pulse"
                      : isLoading
                        ? "bg-amber-500 animate-pulse"
                        : "bg-emerald-600"
                  }`}
                />
                <span className="text-xs font-bold uppercase tracking-wider text-stone-800">
                  {isListening
                    ? labels.counter.listeningLive
                    : isLoading
                      ? labels.counter.parsingIntent
                      : labels.counter.voiceReady}
                </span>
                <span className="vk-mono-num rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-stone-600">
                  {localeCfg.speechLang}
                </span>
              </div>

              <div className="flex h-6 items-end gap-[3px]" aria-label="Audio input level">
                {eqHeights.map((basePct, idx) => {
                  const h = isListening
                    ? Math.max(20, Math.min(100, Math.round((micLevel || 24) * (0.45 + (idx % 4) * 0.22))))
                    : isLoading
                      ? Math.max(28, Math.round(basePct * 0.72))
                      : Math.max(24, Math.round(basePct * 0.45));
                  return (
                    <span
                      key={idx}
                      style={{ height: `${h}%` }}
                      className={`w-[3px] rounded-full ${
                        isListening ? "bg-emerald-600" : isLoading ? "bg-amber-500" : "bg-stone-300"
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            <form onSubmit={(e) => void handleSubmitForm(e)} className="space-y-3 p-4">
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <Button
                  type="button"
                  size="lg"
                  variant={isListening ? "destructive" : "default"}
                  onClick={() => void toggleMic()}
                  className="h-12 shrink-0 rounded-xl px-4 text-sm font-bold"
                >
                  {isListening ? (
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                  {isListening ? labels.qa.stopQuestion : labels.qa.speakQuestion}
                </Button>

                <input
                  type="text"
                  value={questionText}
                  onChange={(e) => setQuestionText(e.target.value)}
                  placeholder={labels.qa.inputPlaceholder}
                  className="min-h-[48px] flex-1 rounded-xl border border-stone-300 bg-[#F7F6F2] px-3.5 text-sm font-medium text-stone-950 placeholder:text-stone-400 focus:border-emerald-700 focus:bg-white focus:outline-none"
                />
              </div>

              {speechStatus ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  {speechStatus}
                </p>
              ) : null}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-600">
                    {labels.qa.customerFilterLabel}
                  </span>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedCustomerId(nextId);
                      if (nextId) {
                        const chosen = customerOptions.find((c) => c.id === nextId);
                        const prompt = `${chosen?.label ?? ""} ${labels.qa.presets.CUSTOMER_BALANCE.label}`.trim();
                        setQuestionText(prompt);
                        void executeQuery(
                          {
                            queryId: "CUSTOMER_BALANCE",
                            customerId: nextId,
                            ...(chosen ? { customerQuery: chosen.label } : {})
                          },
                          prompt
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleAskText(questionText);
                      }
                    }}
                    className="min-h-[40px] w-full rounded-xl border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-800 focus:border-emerald-700 focus:outline-none"
                  >
                    <option value="">{labels.qa.allCustomersOpt}</option>
                    {customerOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-600">
                    {labels.qa.productFilterLabel}
                  </span>
                  <select
                    value={selectedProductId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedProductId(nextId);
                      if (nextId) {
                        const chosen = productOptions.find((p) => p.id === nextId);
                        const prompt = `${chosen?.label ?? ""} ${labels.qa.presets.COST_MARGIN_WHISPER.label}`.trim();
                        setQuestionText(prompt);
                        void executeQuery(
                          {
                            queryId: "COST_MARGIN_WHISPER",
                            productId: nextId,
                            ...(chosen ? { productQuery: chosen.label } : {})
                          },
                          prompt
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleAskText(questionText);
                      }
                    }}
                    className="min-h-[40px] w-full rounded-xl border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-800 focus:border-emerald-700 focus:outline-none"
                  >
                    <option value="">{labels.qa.allProductsOpt}</option>
                    {productOptions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <Button
                type="submit"
                variant="ink"
                disabled={isLoading || !questionText.trim()}
                className="min-h-[44px] w-full text-sm font-bold"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                {isLoading ? labels.qa.askingBtn : labels.qa.askBtn}
              </Button>
            </form>
          </section>

          {/* 5 Parameterized Quick-Ask Presets */}
          <section className="space-y-2.5 rounded-2xl border border-stone-200/90 bg-white p-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
              {labels.qa.quickPresetsTitle}
            </h3>
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {QUERY_IDS.map((queryId) => {
                const info = labels.qa.presets[queryId];
                const isSelected = activeSpec.queryId === queryId;
                return (
                  <button
                    key={queryId}
                    type="button"
                    onClick={() => void handlePresetClick(queryId)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-[#FAF9F6] ${
                      isSelected ? "bg-emerald-50/70" : "bg-white"
                    }`}
                  >
                    <div>
                      <p className="text-sm font-bold text-stone-950">{info.label}</p>
                      <p className="mt-0.5 text-xs text-stone-500">{info.hint}</p>
                    </div>
                    <span className="vk-mono-num shrink-0 rounded-lg border border-stone-200 bg-[#F7F6F2] px-2 py-1 text-[11px] font-bold text-stone-700">
                      →
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* RIGHT PANE: Answer Stage with Privacy Veil + Q&A History */}
        <div className="space-y-5 lg:col-span-7">
          <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_8px_28px_-8px_rgba(28,25,23,0.1)]">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-stone-950 px-5 py-3.5 text-white">
              <div className="flex items-center gap-2">
                <MessageSquareText className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span className="text-sm font-bold">
                  {result?.title ?? labels.counter.queryCardTitle}
                </span>
              </div>
              {result?.suppressTts ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-bold text-amber-200">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  {isVeiled ? labels.counter.privacyVeilLabel : labels.counter.audioSuppressedHint}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-bold text-emerald-200">
                  <Volume2 className="h-3 w-3" aria-hidden="true" />
                  {labels.qa.publicReadyLabel}
                </span>
              )}
            </div>

            <div className="space-y-4 p-5">
              {errorMsg ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              ) : null}

              {isLoading ? (
                <p className="text-sm font-medium text-stone-600">{labels.counter.checkingLedger}</p>
              ) : result ? (
                <>
                  {result.totalPaise !== undefined ? (
                    <div className="rounded-xl border border-stone-200 bg-[#F7F6F2] px-4 py-4">
                      <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
                        {labels.common.totalAmount}
                      </p>
                      <p className="vk-mono-num mt-1 text-3xl font-extrabold text-stone-950">
                        {isVeiled ? "₹ ••••" : `₹${formatPaiseAsRupees(result.totalPaise)}`}
                      </p>
                    </div>
                  ) : null}

                  <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-base font-medium text-stone-800">
                    {isVeiled ? labels.counter.privateHiddenHint : result.summaryText}
                  </div>

                  {result.rows.length > 0 && !isVeiled ? (
                    <div className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-[#FAF9F6]">
                      {result.rows.map((row, idx) => (
                        <div
                          key={idx}
                          className="vk-mono-num flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                        >
                          {Object.entries(row).map(([k, v]) => (
                            <span key={k} className="text-stone-700">
                              <strong className="text-stone-950">{k}:</strong>{" "}
                              {v === null ? "-" : String(v)}
                            </span>
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {result.suppressTts ? (
                      <>
                        <Button
                          type="button"
                          variant={revealed ? "outline" : "ink"}
                          onClick={() => {
                            const nextRevealed = !revealed;
                            setRevealed(nextRevealed);
                            setPrivacyMaskMode(!nextRevealed);
                          }}
                          className="min-h-[46px] px-4 text-sm"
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
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                          <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
                          {labels.counter.audioSuppressedHint}
                        </span>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleSpeakAnswer}
                        className="min-h-[46px] px-4 text-sm"
                      >
                        <Volume2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        {labels.counter.speakAnswer}
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <div className="py-6 text-center">
                  <p className="text-base font-bold text-stone-900">{labels.qa.emptyTitle}</p>
                  <p className="mt-1 text-sm text-stone-600">{labels.qa.emptySubtitle}</p>
                </div>
              )}
            </div>
          </section>

          {history.length > 0 ? (
            <section className="space-y-2.5 rounded-2xl border border-stone-200/90 bg-white p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500">
                {labels.qa.historyTitle} ({history.length})
              </h3>
              <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
                {history.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveSpec(item.spec);
                      setResult(item.response);
                      setRevealed(!privacyMaskMode);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-[#FAF9F6]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-bold text-stone-900">{item.response.title}</p>
                      <p className="truncate text-stone-500">{item.question}</p>
                    </div>
                    <span className="vk-mono-num shrink-0 font-bold text-stone-700">
                      {item.response.suppressTts && privacyMaskMode
                        ? "₹ ••••"
                        : item.response.totalPaise !== undefined
                          ? `₹${formatPaiseAsRupees(item.response.totalPaise)}`
                          : "→"}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </main>
  );
}
