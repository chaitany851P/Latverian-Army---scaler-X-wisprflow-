"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  parseSandboxUtterance,
  rupeesToPaise,
  type BootstrapProduct,
  type CreatePurchaseRequest,
  type SeedSku,
  type StorePreset,
  type TransactionDraft
} from "@voicekhata/shared";
import { CheckCircle2, Mic, MicOff, PackagePlus, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "../../components/ui/button";
import { getAuthSession } from "../../lib/api-client";
import { getSpeechRecognitionConstructor, type BrowserSpeechRecognition } from "../../lib/speech";
import { getFeatureLabels } from "../../messages/feature-translations";
import { getLocaleConfig, type AppLocale } from "../../messages/translations";
import { buildPurchaseRequestFromDraft } from "../sync/sync-engine";

interface VoiceStockCardProps {
  locale: AppLocale;
  preset: StorePreset;
  products: BootstrapProduct[];
  isAuthenticated: boolean;
  onConfirmPurchase: (req: CreatePurchaseRequest, summaryLabel: string) => Promise<void>;
}

const API_URL = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";

function toSeedSkus(
  products: BootstrapProduct[],
  preset: StorePreset,
  isAuthenticated: boolean
): SeedSku[] {
  if (products.length === 0) {
    return isAuthenticated ? [] : getCatalogForPreset(preset);
  }
  return products.map((p) => ({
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
  }));
}

export function VoiceStockCard({
  locale,
  preset,
  products,
  isAuthenticated,
  onConfirmPurchase
}: VoiceStockCardProps) {
  const labels = getFeatureLabels(locale);
  const localeCfg = getLocaleConfig(locale);

  const [transcript, setTranscript] = useState("");
  const [draft, setDraft] = useState<TransactionDraft | null>(null);
  const [englishSummary, setEnglishSummary] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [totalCostRupees, setTotalCostRupees] = useState("0.00");
  const [paymentMode, setPaymentMode] = useState<"CASH" | "UPI" | "CREDIT">("CASH");
  const [batchNo, setBatchNo] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Voice recording state
  const [isListening, setIsListening] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speechStatus, setSpeechStatus] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const analyserIntervalRef = useRef<number | null>(null);
  const idempotencyKeyRef = useRef("");

  const eqHeights = [30, 56, 78, 44, 92, 66, 98, 52, 82, 42];
  const catalog = useMemo(() => toSeedSkus(products, preset, isAuthenticated), [products, preset, isAuthenticated]);

  const applyParsedDraft = useCallback(
    (rawText: string, nextDraft: TransactionDraft, summary: string, subtotalPaise: number) => {
      const normalizedDraft: TransactionDraft = {
        ...nextDraft,
        intent: "PURCHASE",
        rawTranscript: rawText
      };
      const resolvedTotalPaise =
        subtotalPaise > 0
          ? subtotalPaise
          : normalizedDraft.paymentSplit.cashPaise +
            normalizedDraft.paymentSplit.upiPaise +
            normalizedDraft.paymentSplit.udhaarPaise;

      idempotencyKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `vstock-${Date.now()}`;

      setDraft(normalizedDraft);
      setEnglishSummary(summary || rawText);
      setSupplierName(normalizedDraft.customerName ?? "");
      setTotalCostRupees(formatPaiseAsRupees(Math.max(0, resolvedTotalPaise)));
      if (normalizedDraft.paymentSplit.upiPaise > normalizedDraft.paymentSplit.cashPaise) {
        setPaymentMode("UPI");
      } else if (normalizedDraft.paymentSplit.udhaarPaise > 0 && normalizedDraft.paymentSplit.cashPaise === 0) {
        setPaymentMode("CREDIT");
      } else {
        setPaymentMode("CASH");
      }
      setParseError(null);
    },
    []
  );

  const handleParseStock = useCallback(
    (inputText: string) => {
      const cleaned = inputText.trim();
      if (!cleaned) return;
      setTranscript(cleaned);
      setSpeechStatus(null);
      setIsParsing(true);
      try {
        const res = parseSandboxUtterance(cleaned, preset, undefined, { catalog });
        applyParsedDraft(cleaned, res.draft, res.englishSummary, res.subtotalPaise);
      } finally {
        setIsParsing(false);
      }
    },
    [applyParsedDraft, catalog, preset]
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

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (analyserIntervalRef.current) window.clearInterval(analyserIntervalRef.current);
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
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
        const spoken = last?.[0]?.transcript ?? "";
        setTranscript(spoken);
        if (last?.isFinal) {
          handleParseStock(spoken);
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
          if (audioChunksRef.current.length > 0 && isAuthenticated) {
            const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
            const fd = new FormData();
            fd.append("audio", blob, "restock.webm");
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
                  draft?: TransactionDraft;
                  englishSummary?: string;
                  subtotalPaise?: number;
                };
                if (json.transcript) {
                  setTranscript(json.transcript);
                }
                if (json.draft) {
                  applyParsedDraft(
                    json.transcript ?? transcript,
                    json.draft,
                    json.englishSummary ?? "",
                    json.subtotalPaise ?? 0
                  );
                  return;
                }
              }
            } catch {
              // Fall back to local parser below
            }
          }
          if (transcript.trim()) {
            handleParseStock(transcript);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start();
      }

      if (SpeechRec && (!isAuthenticated || typeof MediaRecorder === "undefined")) {
        const rec = new SpeechRec();
        rec.lang = localeCfg.speechLang;
        rec.continuous = false;
        rec.interimResults = true;
        rec.onresult = (event) => {
          const last = event.results[event.results.length - 1];
          const spoken = last?.[0]?.transcript ?? "";
          setTranscript(spoken);
          if (last?.isFinal) {
            handleParseStock(spoken);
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
    applyParsedDraft,
    handleParseStock,
    isAuthenticated,
    isListening,
    locale,
    localeCfg.speechLang,
    preset,
    stopRecording,
    transcript
  ]);

  const handleConfirm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!draft) return;
    setParseError(null);

    const parsedCost = Number(totalCostRupees);
    const totalPaise = Number.isFinite(parsedCost) && parsedCost > 0 ? rupeesToPaise(parsedCost) : 0;

    const draftForBuild: TransactionDraft = {
      ...draft,
      ...(supplierName.trim() ? { customerName: supplierName.trim() } : {}),
      paymentSplit: {
        cashPaise: paymentMode === "CASH" ? totalPaise : 0,
        upiPaise: paymentMode === "UPI" ? totalPaise : 0,
        udhaarPaise: paymentMode === "CREDIT" ? totalPaise : 0
      }
    };

    const req = buildPurchaseRequestFromDraft({
      idempotencyKey:
        idempotencyKeyRef.current ||
        `vstock-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      draft: draftForBuild,
      subtotalPaise: totalPaise,
      cachedProducts: products,
      source: "VOICE"
    });

    if (!req) {
      setParseError("Enter a valid cost or item quantity before adding stock.");
      return;
    }

    const trimmedBatch = batchNo.trim();
    const trimmedExpiry = expiryDate.trim();
    if ((trimmedBatch || (trimmedExpiry && /^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry))) && req.items[0]) {
      req.items[0] = {
        ...req.items[0],
        ...(trimmedBatch ? { batchNo: trimmedBatch } : {}),
        ...(trimmedExpiry && /^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry)
          ? { expiryDate: trimmedExpiry }
          : {})
      };
    }

    const summaryLabel =
      draft.items.length > 0
        ? draft.items.map((it) => `${it.canonicalName} (${it.quantityBase} ${it.unitLabel})`).join(", ")
        : transcript;

    setIsSaving(true);
    try {
      await onConfirmPurchase(req, summaryLabel);
      setDraft(null);
      setTranscript("");
      setBatchNo("");
      setExpiryDate("");
    } finally {
      setIsSaving(false);
    }
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleParseStock(transcript);
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-emerald-200/90 bg-white shadow-[0_2px_12px_-4px_rgba(28,25,23,0.06)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 bg-[#FAF9F6] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <h3 className="text-sm font-bold text-stone-950">{labels.inventory.voiceStockTitle}</h3>
          <span className="vk-mono-num rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-stone-600">
            {localeCfg.speechLang}
          </span>
        </div>

        <div className="flex h-5 items-end gap-[3px]" aria-label="Stock audio level">
          {eqHeights.map((basePct, idx) => {
            const h = isListening
              ? Math.max(20, Math.min(100, Math.round((micLevel || 24) * (0.45 + (idx % 4) * 0.22))))
              : isParsing
                ? Math.max(28, Math.round(basePct * 0.72))
                : Math.max(24, Math.round(basePct * 0.45));
            return (
              <span
                key={idx}
                style={{ height: `${h}%` }}
                className={`w-[3px] rounded-full ${
                  isListening ? "bg-emerald-600" : isParsing ? "bg-amber-500" : "bg-stone-300"
                }`}
              />
            );
          })}
        </div>
      </div>

      <div className="space-y-3 p-4 sm:p-5">
        <p className="text-xs text-stone-600">{labels.inventory.voiceStockHint}</p>

        <div className="flex flex-col gap-2.5 sm:flex-row">
          <Button
            type="button"
            variant={isListening ? "destructive" : "default"}
            onClick={() => void toggleMic()}
            className="h-12 shrink-0 rounded-xl px-4 text-sm font-bold"
          >
            {isListening ? (
              <MicOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
            {isListening ? labels.inventory.voiceStockStopBtn : labels.inventory.voiceStockSpeakBtn}
          </Button>

          <input
            type="text"
            aria-label={labels.inventory.voiceStockTitle}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={labels.inventory.voiceStockPlaceholder}
            className="min-h-[48px] flex-1 rounded-xl border border-stone-300 bg-[#F7F6F2] px-3.5 text-sm font-medium text-stone-950 placeholder:text-stone-400 focus:border-emerald-700 focus:bg-white focus:outline-none"
          />

          <Button
            type="button"
            variant="ink"
            disabled={isParsing || !transcript.trim()}
            onClick={() => handleParseStock(transcript)}
            className="h-12 shrink-0 rounded-xl px-4 text-sm font-bold"
          >
            {labels.inventory.voiceStockParseBtn}
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            { label: labels.inventory.voiceStockSampleChip1, raw: "2 bori chawal 1800" },
            { label: labels.inventory.voiceStockSampleChip2, raw: "10 pack amul taaza milk 500" }
          ].map((chip) => (
            <button
              key={chip.raw}
              type="button"
              onClick={() => handleParseStock(chip.raw)}
              className="cursor-pointer rounded-lg border border-stone-200 bg-[#F7F6F2] px-2.5 py-1 text-xs font-medium text-stone-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50"
            >
              {chip.label}
            </button>
          ))}
        </div>

        {speechStatus ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            {speechStatus}
          </p>
        ) : null}

        {draft ? (
          <form
            onSubmit={(e) => void handleConfirm(e)}
            className="mt-3 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2.5 py-0.5 text-[11px] font-bold text-white">
                  <PackagePlus className="h-3 w-3" aria-hidden="true" />
                  {labels.counter.purchaseCardTitle}
                </span>
                <p className="text-sm font-bold text-stone-950">{englishSummary}</p>
              </div>
              <button
                type="button"
                aria-label={labels.inventory.voiceStockCancelBtn}
                onClick={() => setDraft(null)}
                className="cursor-pointer rounded-lg p-1.5 text-stone-500 hover:bg-white hover:text-stone-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {draft.items.length > 0 ? (
              <div className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
                {draft.items.map((item) => (
                  <div
                    key={`${item.skuId}-${item.quantityBase}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                  >
                    <span className="font-bold text-stone-950">{item.canonicalName}</span>
                    <span className="vk-mono-num font-semibold text-stone-700">
                      {item.quantityBase} {item.unitLabel === "kg" || item.unitLabel === "g" ? "g" : item.unitLabel} · ₹
                      {formatPaiseAsRupees(item.lineTotalPaise)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700">
                  {labels.counter.totalCostLabel}
                </span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={totalCostRupees}
                  onChange={(e) => setTotalCostRupees(e.target.value)}
                  className="vk-mono-num min-h-[40px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700">
                  {labels.counter.supplierOptional}
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700">Batch</span>
                <input
                  type="text"
                  maxLength={64}
                  value={batchNo}
                  onChange={(e) => setBatchNo(e.target.value)}
                  placeholder="B-301"
                  className="vk-mono-num min-h-[40px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700">Expiry</span>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="vk-mono-num min-h-[40px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex gap-1.5">
                {(["CASH", "UPI", "CREDIT"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPaymentMode(mode)}
                    className={`min-h-[38px] cursor-pointer rounded-xl border px-3 text-xs font-bold ${
                      paymentMode === mode
                        ? "border-stone-900 bg-stone-900 text-white"
                        : "border-stone-300 bg-white text-stone-700"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              <Button
                type="submit"
                disabled={isSaving}
                className="min-h-[42px] px-5 text-sm font-bold"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {isSaving ? labels.common.saving : labels.inventory.voiceStockConfirmBtn}
              </Button>
            </div>

            {parseError ? (
              <p role="alert" className="text-xs font-semibold text-red-700">
                {parseError}
              </p>
            ) : null}
          </form>
        ) : null}
      </div>
    </section>
  );
}
