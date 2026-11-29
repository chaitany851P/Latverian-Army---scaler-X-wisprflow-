"use client";

import {
  buildEnglishSummary,
  formatPaiseAsRupees,
  getCatalogForPreset,
  parseSandboxUtterance,
  rupeesToPaise,
  splitMrpInclusiveTax,
  StorePresetSchema,
  type SandboxParseResult,
  type SeedCustomer,
  type StorePreset
} from "@voicekhata/shared";
import { AlertTriangle, CheckCircle2, Database, ExternalLink, FileText, Languages, Mic, MicOff, Plus, QrCode, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger
} from "../../components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { buildGeneratedBill, getMonthEndIsoDate, type GeneratedBill } from "../../lib/bill";
import { offlineCounterDb, type HoldCartState, type OfflinePendingDraft } from "../../lib/offline-db";
import { getSpeechRecognitionConstructor, type BrowserSpeechRecognition } from "../../lib/speech";
import { generateUpiQrDataUrl } from "../../lib/upi-qr";
import { getLocaleConfig, SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { BillPreviewDialog } from "./bill-preview-dialog";
import type {
  CounterActiveCartBridge,
  CounterBenchProps,
  QuickTapSkuInput
} from "./counter-bench.types";

const emptySubscribe = () => () => {};

const API_URL = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";

const PRESET_LABELS: Record<StorePreset, string> = {
  kirana: "Kirana",
  dairy: "Dairy",
  produce: "Produce",
  stationery: "Stationery",
  general: "General Store",
  mini_supermarket: "Mini Supermarket"
};

const SAMPLE_UTTERANCES = [
  "रमेश भाई के खाते में 2 किलो खान 20 रुपए किलो",
  "Ramesh ko 2 kilo chawal, 1 litre doodh, 100 rupaye jama, baaki mahine ke end mein",
  "200 rupaye chai aur transport kharcha",
  "Nahi 2 nahi 1 kilo"
];

export function CounterBench(props: CounterBenchProps = {}) {
  const mode = props.mode ?? "standalone";
  const shopContext = props.shopContext;
  const injectedCatalogContext = props.injectedCatalogContext;
  const workspaceStorageKey = shopContext ? `workspace:${shopContext.shopId}` : "workspace";

  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const t = useTranslations("app");
  const [internalLocale, setInternalLocale] = useState<AppLocale>("hi");
  const locale = props.locale ?? internalLocale;
  const handleSelectLocale = useCallback(
    (next: AppLocale) => {
      if (props.onLocaleChange) {
        props.onLocaleChange(next);
      } else {
        setInternalLocale(next);
      }
    },
    [props]
  );
  const localeCfg = getLocaleConfig(locale);

  const [preset, setPreset] = useState<StorePreset>(shopContext?.preset ?? "kirana");
  const [carts, setCarts] = useState<HoldCartState[]>(() => {
    const initialSample = SAMPLE_UTTERANCES[0] ?? "";
    const initialParsed = parseSandboxUtterance(initialSample, "kirana");
    return [
      {
        id: "cart-1",
        label: "Cart 1",
        transcript: initialSample,
        parsed: initialParsed,
        selectedCustomer:
          initialParsed.candidateCustomers.length === 1
            ? (initialParsed.candidateCustomers[0] ?? null)
            : null,
        dueDateIso: getMonthEndIsoDate(),
        source: "browser"
      }
    ];
  });
  const [activeCartId, setActiveCartId] = useState("cart-1");
  const [activeTab, setActiveTab] = useState<"counter" | "offline" | "catalog">("counter");
  const [isListening, setIsListening] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speechStatus, setSpeechStatus] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflinePendingDraft[]>([]);
  const [previewBill, setPreviewBill] = useState<GeneratedBill | null>(null);
  const [previewIsFromOffline, setPreviewIsFromOffline] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [apiHealth, setApiHealth] = useState<string>("Not checked yet");

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const listenStartedAtRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const hasLoadedHoldWorkspaceRef = useRef(false);

  const activeCart = carts.find((c) => c.id === activeCartId) ?? carts[0]!;
  const activeCartRef = useRef(activeCart);
  activeCartRef.current = activeCart;

  const updateActiveCart = useCallback(
    (updater: (prev: HoldCartState) => HoldCartState) => {
      setCarts((prev) => prev.map((c) => (c.id === activeCartId ? updater(c) : c)));
    },
    [activeCartId]
  );

  const loadOfflineDrafts = useCallback(async () => {
    const rows = await offlineCounterDb.pendingDrafts.orderBy("id").reverse().toArray();
    setOfflineDrafts(rows);
  }, []);

  useEffect(() => {
    void loadOfflineDrafts();
  }, [loadOfflineDrafts]);

  useEffect(() => {
    let cancelled = false;
    hasLoadedHoldWorkspaceRef.current = false;
    const restoreWorkspace = async () => {
      try {
        const saved = await offlineCounterDb.holdCarts.get(workspaceStorageKey);
        if (!cancelled && saved && saved.carts.length > 0) {
          setPreset(saved.preset);
          setCarts(saved.carts);
          const validActive = saved.carts.some((c) => c.id === saved.activeCartId)
            ? saved.activeCartId
            : saved.carts[0]!.id;
          setActiveCartId(validActive);
        }
      } catch {
        // Keep initial default cart when IndexedDB is unavailable
      } finally {
        if (!cancelled) {
          hasLoadedHoldWorkspaceRef.current = true;
        }
      }
    };
    void restoreWorkspace();
    return () => {
      cancelled = true;
    };
  }, [workspaceStorageKey]);

  useEffect(() => {
    if (shopContext?.preset) {
      setPreset(shopContext.preset);
    }
  }, [shopContext?.preset]);

  useEffect(() => {
    if (!hasLoadedHoldWorkspaceRef.current) return;
    void offlineCounterDb.holdCarts
      .put({
        id: workspaceStorageKey,
        preset,
        activeCartId,
        carts,
        updatedAt: new Date().toISOString()
      })
      .catch(() => {
        // Ignore IndexedDB quota/storage errors so live billing stays unblocked
      });
  }, [carts, activeCartId, preset, workspaceStorageKey]);

  const stopAudioMonitor = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      stopAudioMonitor();
    };
  }, [stopAudioMonitor]);

  const applyParsedResult = useCallback(
    (textToParse: string, data: SandboxParseResult, source: "api" | "browser") => {
      if (data.draft.voiceAction === "HOLD_NEW_CART") {
        const nextNum = carts.length + 1;
        const newId = `cart-${nextNum}`;
        setCarts((prev) => [
          ...prev,
          {
            id: newId,
            label: `Cart ${nextNum}`,
            transcript: "",
            parsed: null,
            selectedCustomer: null,
            dueDateIso: getMonthEndIsoDate(),
            source: null
          }
        ]);
        setActiveCartId(newId);
        setSpeechStatus("Voice command: parked active cart and opened a new cart.");
        return;
      }

      if (data.draft.voiceAction === "CONFIRM_DRAFT") {
        if (
          data.draft.intent === "EXPENSE" ||
          data.draft.intent === "PURCHASE" ||
          data.draft.intent === "QUERY" ||
          (data.draft.intent === "CORRECTION" && data.draft.underlyingIntent === "PURCHASE")
        ) {
          setSpeechStatus("Use the inline confirmation card below to confirm this non-sale action.");
          return;
        }
        if (data.draft.ambiguousFields.length > 0 && activeCartRef.current.selectedCustomer === null) {
          setSpeechStatus("Select an unambiguous item or customer chip before confirming.");
          return;
        }
        const curr = activeCartRef.current;
        const customer =
          curr.selectedCustomer ??
          (data.candidateCustomers.length === 1 ? data.candidateCustomers[0] : null);
        const bill = buildGeneratedBill({
          preset,
          dueDateIso: curr.dueDateIso,
          ...(customer
            ? { customerName: customer.displayName, previousBalancePaise: customer.previousBalancePaise }
            : {}),
          subtotalPaise: data.subtotalPaise,
          taxPaise: data.taxPaise,
          englishSummary: data.englishSummary,
          draft: data.draft
        });
        setPreviewIsFromOffline(false);
        setPreviewBill(bill);
        setSpeechStatus("Voice confirmation matched: review bill to finalize.");
        return;
      }

      updateActiveCart((prev) => ({
        ...prev,
        transcript: textToParse,
        parsed: data,
        selectedCustomer: data.draft.customerId
          ? (data.candidateCustomers.find((c) => c.customerId === data.draft.customerId) ??
            prev.selectedCustomer)
          : data.candidateCustomers.length === 1
            ? (data.candidateCustomers[0] ?? null)
            : null,
        source
      }));
    },
    [carts.length, preset, updateActiveCart]
  );

  const runParse = useCallback(
    async (
      textToParse: string,
      targetPreset: StorePreset,
      options?: { skipActiveContext?: boolean }
    ) => {
      const currentParsed = options?.skipActiveContext ? null : (activeCartRef.current?.parsed ?? null);
      setIsParsing(true);
      try {
        const res = await fetch(`${API_URL}/api/v1/voice/parse`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: textToParse,
            preset: targetPreset,
            languageCode: localeCfg.speechLang,
            ...(shopContext?.shopId ? { shopId: shopContext.shopId } : {}),
            ...(currentParsed ? { activeResult: currentParsed } : {}),
            ...(injectedCatalogContext?.catalog ? { catalog: injectedCatalogContext.catalog } : {}),
            ...(injectedCatalogContext?.customers ? { customers: injectedCatalogContext.customers } : {})
          })
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as SandboxParseResult;
        applyParsedResult(textToParse, data, "api");
      } catch {
        const localData = parseSandboxUtterance(
          textToParse,
          targetPreset,
          currentParsed ?? undefined,
          injectedCatalogContext
        );
        applyParsedResult(textToParse, localData, "browser");
      } finally {
        setIsParsing(false);
      }
    },
    [applyParsedResult, injectedCatalogContext, localeCfg.speechLang, shopContext?.shopId]
  );

  const toggleMic = async () => {
    if (isListening) {
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      stopAudioMonitor();
      setIsListening(false);
      return;
    }

    const SpeechCtor = getSpeechRecognitionConstructor();
    setSpeechStatus(null);
    listenStartedAtRef.current = Date.now();

    let micStream: MediaStream | null = null;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = micStream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(micStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = ((data[i] ?? 128) - 128) / 128;
          sum += v * v;
        }
        const rms = Math.min(100, Math.round(Math.sqrt(sum / data.length) * 350));
        setMicLevel(rms);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      setSpeechStatus("Microphone permission denied or no audio device detected.");
      if (!SpeechCtor) {
        return;
      }
    }

    if (SpeechCtor) {
      const rec = new SpeechCtor();
      rec.lang = localeCfg.speechLang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        if (!last) return;
        const transcriptText = last[0]?.transcript ?? "";
        updateActiveCart((prev) => ({ ...prev, transcript: transcriptText }));
        if (last.isFinal) {
          const elapsedMs = Date.now() - listenStartedAtRef.current;
          if (!transcriptText.trim() || (elapsedMs < 500 && transcriptText.trim().length < 3)) {
            setSpeechStatus("Clip under 0.5s or unclear — hold mic slightly longer and speak.");
            return;
          }
          void runParse(transcriptText, preset);
        }
      };
      rec.onerror = (ev) => {
        setSpeechStatus(`Mic error: ${ev.error}`);
        setIsListening(false);
        stopAudioMonitor();
      };
      rec.onend = () => {
        setIsListening(false);
        stopAudioMonitor();
      };
      recognitionRef.current = rec;
      rec.start();
      setIsListening(true);
      return;
    }

    // MediaRecorder -> Sarvam ASR backend fallback when browser Web Speech API is unavailable
    if (typeof MediaRecorder !== "undefined" && micStream) {
      try {
        const recorder = new MediaRecorder(micStream);
        mediaChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) {
            mediaChunksRef.current.push(ev.data);
          }
        };
        recorder.onstop = async () => {
          const durationMs = Date.now() - listenStartedAtRef.current;
          if (durationMs < 500) {
            setSpeechStatus("Audio clip under 0.5s — skipped noisy tap.");
            return;
          }
          const blob = new Blob(mediaChunksRef.current, { type: recorder.mimeType || "audio/webm" });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let bin = "";
          for (let i = 0; i < bytes.length; i += 1) {
            bin += String.fromCharCode(bytes[i] ?? 0);
          }
          const audioBase64 = btoa(bin);
          setIsParsing(true);
          try {
            const currentParsed = activeCartRef.current?.parsed ?? null;
            const res = await fetch(`${API_URL}/api/v1/voice/parse`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                audioBase64,
                mimeType: blob.type || "audio/webm",
                durationMs,
                languageCode: localeCfg.speechLang,
                preset,
                ...(shopContext?.shopId ? { shopId: shopContext.shopId } : {}),
                ...(currentParsed ? { activeResult: currentParsed } : {})
              })
            });
            if (!res.ok) {
              const errJson = (await res.json().catch(() => ({}))) as { error?: string };
              setSpeechStatus(
                errJson.error ??
                  "Server ASR unavailable (set SARVAM_API_KEY in .env) — use Chrome, Wispr Flow, or typing."
              );
              return;
            }
            const parsedJson = (await res.json()) as SandboxParseResult;
            applyParsedResult(parsedJson.draft.rawTranscript, parsedJson, "api");
          } catch {
            setSpeechStatus("Unable to reach ASR server — type or paste via Wispr Flow directly.");
          } finally {
            setIsParsing(false);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsListening(true);
        return;
      } catch {
        stopAudioMonitor();
      }
    }

    setSpeechStatus("Browser SpeechRecognition unavailable here; use Wispr Flow or type directly.");
  };

  const handleHoldNewCart = () => {
    const nextNum = carts.length + 1;
    const newId = `cart-${nextNum}`;
    setCarts((prev) => [
      ...prev,
      {
        id: newId,
        label: `Cart ${nextNum}`,
        transcript: "",
        parsed: null,
        selectedCustomer: null,
        dueDateIso: getMonthEndIsoDate(),
        source: null
      }
    ]);
    setActiveCartId(newId);
  };

  const selectCandidateCustomer = (cust: SeedCustomer) => {
    updateActiveCart((prev) => {
      if (!prev.parsed) {
        return { ...prev, selectedCustomer: cust };
      }
      const nextDraft = {
        ...prev.parsed.draft,
        customerId: cust.customerId,
        customerName: cust.displayName,
        ambiguousFields: prev.parsed.draft.ambiguousFields.filter((f) => f !== "customerId")
      };
      const baseWarnings = prev.parsed.warnings.filter(
        (w) => !w.startsWith("Multiple customers matched") && !w.startsWith("Credit warning:")
      );
      const nextWarnings =
        cust.riskTier === "RED" && nextDraft.paymentSplit.udhaarPaise > 0
          ? [...baseWarnings, `Credit warning: ${cust.displayName} is RED tier (overdue balance).`]
          : baseWarnings;

      return {
        ...prev,
        selectedCustomer: cust,
        parsed: {
          ...prev.parsed,
          draft: nextDraft,
          englishSummary: buildEnglishSummary(nextDraft, prev.parsed.subtotalPaise),
          warnings: nextWarnings
        }
      };
    });
  };

  const applyPaymentSplit = (nextCashPaise: number, nextUpiPaise: number) => {
    updateActiveCart((prev) => {
      if (!prev.parsed) return prev;
      const safeCash = Math.max(0, Math.round(nextCashPaise));
      const safeUpi = Math.max(0, Math.round(nextUpiPaise));
      const isSettlement = prev.parsed.draft.intent === "PAYMENT";
      const nextSubtotal = isSettlement ? safeCash + safeUpi : prev.parsed.subtotalPaise;
      const nextUdhaar = Math.max(0, (isSettlement ? 0 : nextSubtotal) - (safeCash + safeUpi));

      const nextDraft = {
        ...prev.parsed.draft,
        paymentSplit: {
          cashPaise: safeCash,
          upiPaise: safeUpi,
          udhaarPaise: nextUdhaar
        }
      };

      const resolvedCust =
        prev.selectedCustomer ??
        (prev.parsed.candidateCustomers.length === 1
          ? (prev.parsed.candidateCustomers[0] ?? null)
          : null);
      const baseWarnings = prev.parsed.warnings.filter((w) => !w.startsWith("Credit warning:"));
      const nextWarnings =
        resolvedCust?.riskTier === "RED" && nextUdhaar > 0
          ? [...baseWarnings, `Credit warning: ${resolvedCust.displayName} is RED tier (overdue balance).`]
          : baseWarnings;

      return {
        ...prev,
        parsed: {
          ...prev.parsed,
          ...(isSettlement ? { subtotalPaise: nextSubtotal } : {}),
          draft: nextDraft,
          englishSummary: buildEnglishSummary(nextDraft, nextSubtotal),
          warnings: nextWarnings
        }
      };
    });
  };

  const handleSaveOfflineDraft = async (billOverride?: GeneratedBill) => {
    const currentParsed = activeCart.parsed;
    if (!activeCart.transcript.trim() && !billOverride) return;

    const resolvedCust =
      activeCart.selectedCustomer ??
      (currentParsed && currentParsed.candidateCustomers.length === 1
        ? (currentParsed.candidateCustomers[0] ?? null)
        : null);

    const record: OfflinePendingDraft = {
      idempotencyKey: crypto.randomUUID(),
      ...(shopContext?.shopId ? { shopId: shopContext.shopId } : {}),
      rawTranscript: billOverride?.rawTranscript ?? activeCart.transcript,
      createdAt: billOverride?.issuedAtIso ?? new Date().toISOString(),
      synced: 0,
      preset: billOverride?.preset ?? preset,
      previousBalancePaise: billOverride?.previousBalancePaise ?? resolvedCust?.previousBalancePaise ?? 0,
      subtotalPaise: billOverride?.currentBillPaise ?? currentParsed?.subtotalPaise ?? 0,
      taxPaise: billOverride?.taxPaise ?? currentParsed?.taxPaise ?? 0,
      dueDateIso: billOverride?.dueDateIso ?? activeCart.dueDateIso
    };

    const resolvedName = billOverride?.customerName ?? resolvedCust?.displayName;
    if (resolvedName) record.customerName = resolvedName;

    const summary = billOverride?.englishSummary ?? currentParsed?.englishSummary;
    if (summary) record.englishSummary = summary;

    if (billOverride?.billNumber) record.billNumber = billOverride.billNumber;
    if (currentParsed?.draft) record.draft = currentParsed.draft;

    await offlineCounterDb.pendingDrafts.add(record);
    await loadOfflineDrafts();
    props.onOfflineQueueChanged?.();
    setSaveNotice(
      billOverride
        ? `Saved ${billOverride.billNumber} to Offline Queue (Dexie).`
        : "Saved draft items & totals to Offline Queue (Dexie)."
    );
    setTimeout(() => setSaveNotice(null), 3500);
  };

  const handleOpenGenerateBill = () => {
    const currentParsed = activeCart.parsed;
    if (!currentParsed) return;
    const customer =
      activeCart.selectedCustomer ??
      (currentParsed.candidateCustomers.length === 1 ? currentParsed.candidateCustomers[0] : null);
    const bill = buildGeneratedBill({
      preset,
      dueDateIso: activeCart.dueDateIso,
      ...(customer ? { customerName: customer.displayName, previousBalancePaise: customer.previousBalancePaise } : {}),
      subtotalPaise: currentParsed.subtotalPaise,
      taxPaise: currentParsed.taxPaise,
      englishSummary: currentParsed.englishSummary,
      draft: currentParsed.draft
    });
    setPreviewIsFromOffline(false);
    setPreviewBill(bill);
  };

  const handleInspectOfflineBill = (row: OfflinePendingDraft) => {
    if (!row.draft) return;
    const bill = buildGeneratedBill({
      ...(row.billNumber ? { billNumber: row.billNumber } : {}),
      issuedAtIso: row.createdAt,
      ...(row.dueDateIso ? { dueDateIso: row.dueDateIso } : {}),
      preset: row.preset ?? "kirana",
      ...(row.customerName ? { customerName: row.customerName } : {}),
      previousBalancePaise: row.previousBalancePaise ?? 0,
      subtotalPaise: row.subtotalPaise ?? 0,
      taxPaise: row.taxPaise ?? 0,
      englishSummary: row.englishSummary ?? row.rawTranscript,
      draft: row.draft
    });
    setPreviewIsFromOffline(true);
    setPreviewBill(bill);
  };

  const handleLoadOfflineIntoCounter = (row: OfflinePendingDraft) => {
    if (row.preset) {
      setPreset(row.preset);
    }
    if (row.draft) {
      const localResult = parseSandboxUtterance(row.rawTranscript, row.preset ?? preset);
      updateActiveCart((prev) => ({
        ...prev,
        transcript: row.rawTranscript,
        dueDateIso: row.dueDateIso ?? prev.dueDateIso,
        parsed: {
          ...localResult,
          draft: row.draft ?? localResult.draft,
          subtotalPaise: row.subtotalPaise ?? localResult.subtotalPaise,
          taxPaise: row.taxPaise ?? localResult.taxPaise,
          englishSummary: row.englishSummary ?? localResult.englishSummary
        },
        selectedCustomer:
          localResult.candidateCustomers.find((c) => c.displayName === row.customerName) ?? null,
        source: "browser"
      }));
    } else {
      void runParse(row.rawTranscript, row.preset ?? preset, { skipActiveContext: true });
    }
    setActiveTab("counter");
  };

  const handleGenerateQr = async () => {
    const parsed = activeCart.parsed;
    const payablePaise = parsed
      ? parsed.draft.paymentSplit.upiPaise > 0
        ? parsed.draft.paymentSplit.upiPaise
        : parsed.subtotalPaise
      : 10000;
    const amountRupees = formatPaiseAsRupees(Math.max(100, payablePaise));
    const dataUrl = await generateUpiQrDataUrl({
      vpa: shopContext?.upiVpa ?? "voicekhata-demo@upi",
      payeeName: shopContext?.shopName ?? "VoiceKhata Demo Store",
      amountRupees,
      note: "Counter Bill"
    });
    setQrUrl(dataUrl);
  };

  const addQuickTapItem = useCallback(
    (sku: QuickTapSkuInput) => {
      updateActiveCart((prev) => {
        const baseResult: SandboxParseResult = prev.parsed ?? {
          draft: {
            intent: "SALE",
            rawTranscript: prev.transcript,
            items: [],
            paymentSplit: { cashPaise: 0, upiPaise: 0, udhaarPaise: 0 },
            needsConfirmation: true,
            ambiguousFields: []
          },
          normalizedTranscript: "",
          englishSummary: "",
          subtotalPaise: 0,
          taxPaise: 0,
          candidateCustomers: [],
          candidateSkus: [],
          warnings: []
        };
        const baseStepQty = sku.skuType === "loose" ? Math.max(1, sku.baseMultiplier) : 1;
        const nextItems = [...baseResult.draft.items];
        const existingIdx = nextItems.findIndex((i) => i.skuId === sku.skuId);
        if (existingIdx >= 0) {
          const existing = nextItems[existingIdx]!;
          const nextQty = existing.quantityBase + baseStepQty;
          nextItems[existingIdx] = {
            ...existing,
            quantityBase: nextQty,
            lineTotalPaise: Math.max(0, Math.round((nextQty * existing.unitPricePaise) / baseStepQty))
          };
        } else {
          nextItems.push({
            skuId: sku.skuId,
            canonicalName: sku.canonicalName,
            quantityBase: baseStepQty,
            unitLabel: sku.unitLabel,
            unitPricePaise: sku.sellPricePaise,
            lineTotalPaise: sku.sellPricePaise,
            confidence: 1,
            baseMultiplier: baseStepQty,
            gstPercent: sku.gstPercent
          });
        }
        const nextSubtotal = nextItems.reduce((sum, i) => sum + i.lineTotalPaise, 0);
        const nextTax = nextItems.reduce((sum, i) => {
          const rate = i.gstPercent ?? sku.gstPercent;
          return sum + splitMrpInclusiveTax(i.lineTotalPaise, rate).taxPaise;
        }, 0);
        const origCash = baseResult.draft.paymentSplit.cashPaise;
        const origUpi = baseResult.draft.paymentSplit.upiPaise;
        const origUdhaar = baseResult.draft.paymentSplit.udhaarPaise;
        const nextCash = origUpi === 0 && origUdhaar === 0 ? nextSubtotal : origCash;
        const nextUdhaar = Math.max(0, nextSubtotal - nextCash - origUpi);
        const nextDraft = {
          ...baseResult.draft,
          intent: "SALE" as const,
          items: nextItems,
          ambiguousFields: baseResult.draft.ambiguousFields.filter((f) => f !== "items"),
          paymentSplit: { cashPaise: nextCash, upiPaise: origUpi, udhaarPaise: nextUdhaar }
        };
        return {
          ...prev,
          parsed: {
            ...baseResult,
            draft: nextDraft,
            subtotalPaise: nextSubtotal,
            taxPaise: nextTax,
            englishSummary: buildEnglishSummary(nextDraft, nextSubtotal),
            warnings: baseResult.warnings.filter((w) => !w.startsWith("No catalog SKU matched"))
          },
          source: prev.source ?? "browser"
        };
      });
    },
    [updateActiveCart]
  );

  const markCommittedAndReset = useCallback(
    (notice: string) => {
      updateActiveCart((prev) => ({
        ...prev,
        transcript: "",
        parsed: null,
        selectedCustomer: null,
        dueDateIso: getMonthEndIsoDate(),
        source: null
      }));
      setSaveNotice(notice);
      setTimeout(() => setSaveNotice(null), 3500);
    },
    [updateActiveCart]
  );

  const bridge: CounterActiveCartBridge = {
    activeCartId: activeCart.id,
    transcript: activeCart.transcript,
    dueDateIso: activeCart.dueDateIso,
    parsed: activeCart.parsed,
    selectedCustomer: activeCart.selectedCustomer,
    isListening,
    isParsing,
    addQuickTapItem,
    runVoiceText: async (text) => runParse(text, preset),
    markCommittedAndReset
  };

  const handleCheckApiHealth = async () => {
    try {
      const res = await fetch(`${API_URL}/api/v1/health`);
      const json = (await res.json()) as { status: string; service: string };
      setApiHealth(`Online (${json.service}: ${json.status})`);
    } catch {
      setApiHealth(`Offline at ${API_URL} — browser fallback active`);
    }
  };

  const parsed = activeCart.parsed;
  const resolvedCustomer = activeCart.selectedCustomer;
  const hasAmbiguity =
    parsed !== null &&
    (parsed.draft.ambiguousFields.includes("items") ||
      (parsed.draft.ambiguousFields.includes("customerId") && resolvedCustomer === null));
  const presetCatalog = getCatalogForPreset(preset);

  if (!isHydrated) {
    return (
      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8" suppressHydrationWarning>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">{t("title")}</h1>
        <p className="text-sm text-slate-600">{localeCfg.ui.subtitle}</p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8" suppressHydrationWarning>
      {mode === "standalone" ? (
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">{t("title")}</h1>
            <p className="text-sm text-slate-600">{localeCfg.ui.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 h-10">
              <Languages className="h-4 w-4 text-slate-600" />
              <select
                aria-label="App and voice language"
                value={locale}
                onChange={(e) => {
                  handleSelectLocale(e.target.value as AppLocale);
                }}
                className="bg-transparent text-sm font-medium focus:outline-none"
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.label}
                  </option>
                ))}
              </select>
            </div>
            <select
              aria-label="Store preset"
              value={preset}
              onChange={(e) => {
                const nextPreset = e.target.value as StorePreset;
                setPreset(nextPreset);
                if (activeCart.transcript.trim()) {
                  void runParse(activeCart.transcript, nextPreset);
                }
              }}
              className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium"
            >
              {StorePresetSchema.options.map((p) => (
                <option key={p} value={p}>
                  {PRESET_LABELS[p]}
                </option>
              ))}
            </select>
            <a
              href={`${API_URL}/reference/`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Scalar API Docs <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </header>
      ) : null}

      <Tabs value={mode === "embedded" ? "counter" : activeTab} onValueChange={(v) => setActiveTab(v as "counter" | "offline" | "catalog")} className="w-full">
        {mode === "standalone" ? (
          <TabsList>
            <TabsTrigger value="counter">{localeCfg.ui.counterTab}</TabsTrigger>
            <TabsTrigger value="offline">
              {localeCfg.ui.offlineTab} ({offlineDrafts.length})
            </TabsTrigger>
            <TabsTrigger value="catalog">{localeCfg.ui.catalogTab}</TabsTrigger>
          </TabsList>
        ) : null}

        <TabsContent value="counter" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {carts.map((cart) => (
              <button
                key={cart.id}
                type="button"
                onClick={() => setActiveCartId(cart.id)}
                className={`rounded-xl px-3 py-1.5 text-sm font-medium transition-colors ${
                  cart.id === activeCartId
                    ? "bg-slate-900 text-white"
                    : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {cart.label}
              </button>
            ))}
            <Button variant="outline" size="sm" onClick={handleHoldNewCart}>
              <Plus className="h-4 w-4" /> {localeCfg.ui.holdCartBtn}
            </Button>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="lg"
                  variant={isListening ? "destructive" : "default"}
                  onClick={() => void toggleMic()}
                >
                  {isListening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                  {isListening ? localeCfg.ui.stopBtn : localeCfg.ui.speakBtn}
                </Button>
                <span className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700">
                  Mic: {localeCfg.speechLang}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Noise / RMS</span>
                <div className="h-2.5 w-24 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
              </div>
            </div>

            {speechStatus ? (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">{speechStatus}</p>
            ) : null}

            <textarea
              rows={2}
              value={activeCart.transcript}
              onChange={(e) =>
                updateActiveCart((prev) => ({ ...prev, transcript: e.target.value }))
              }
              placeholder={localeCfg.ui.placeholder}
              className="w-full rounded-xl border border-slate-300 p-3 text-base focus:border-emerald-600 focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void runParse(localeCfg.sampleUtterance, preset)}
                  className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Test {localeCfg.code.toUpperCase()} Sample
                </button>
                {SAMPLE_UTTERANCES.map((sample, idx) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => void runParse(sample, preset)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    Sample {idx + 1}
                  </button>
                ))}
              </div>
              <Button
                type="button"
                disabled={isParsing}
                onClick={() => void runParse(activeCart.transcript, preset)}
              >
                {isParsing ? "Parsing..." : localeCfg.ui.parseBtn}
              </Button>
            </div>
          </section>

          {props.slots?.quickTapCatalog?.(bridge)}

          {parsed ? (
            <section
              className={`rounded-2xl border-2 bg-white p-5 shadow-xs space-y-4 ${
                resolvedCustomer?.riskTier === "RED"
                  ? "border-red-400"
                  : hasAmbiguity
                    ? "border-amber-400"
                    : "border-emerald-500"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {hasAmbiguity ? (
                    <AlertTriangle className="h-5 w-5 text-amber-600" />
                  ) : (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  )}
                  <span className="font-semibold text-slate-900">
                    Draft Card · Intent: {parsed.draft.intent}
                  </span>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                  Engine: {activeCart.source === "api" ? "Fastify API Live" : "Browser Fuse.js Engine"}
                </span>
              </div>

              <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700 space-y-1">
                <p>
                  <span className="font-semibold">{localeCfg.ui.translatedLabel}:</span>{" "}
                  {parsed.englishSummary}
                </p>
                {parsed.normalizedTranscript ? (
                  <p className="text-slate-500">Phonetic: {parsed.normalizedTranscript}</p>
                ) : null}
              </div>

              {parsed.candidateCustomers.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-slate-600">
                    Customer Match {hasAmbiguity ? "(Tap to disambiguate)" : ""}:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {parsed.candidateCustomers.map((cust) => (
                      <button
                        key={cust.customerId}
                        type="button"
                        onClick={() => selectCandidateCustomer(cust)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                          resolvedCustomer?.customerId === cust.customerId
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-slate-300 bg-slate-50 text-slate-800"
                        }`}
                      >
                        {cust.displayName} · Prev ₹{formatPaiseAsRupees(cust.previousBalancePaise)} ({cust.riskTier})
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {props.slots?.customerRiskBanner?.(resolvedCustomer, parsed.draft.paymentSplit.udhaarPaise)}
              {parsed.draft.intent === "QUERY" ? props.slots?.queryResultCard?.(bridge) : null}
              {parsed.draft.intent === "EXPENSE" ? props.slots?.expenseConfirmCard?.(bridge) : null}

              {parsed.draft.items.length > 0 ? (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {parsed.draft.items.map((item) => (
                    <div key={`${item.skuId}-${item.quantityBase}`} className="flex items-center justify-between px-3 py-2 text-sm">
                      <div>
                        <span className="font-medium text-slate-900">{item.canonicalName}</span>
                        <span className="ml-2 text-xs text-slate-500">
                          {item.quantityBase} {item.unitLabel === "kg" || item.unitLabel === "g" ? "base g" : item.unitLabel} @ ₹{formatPaiseAsRupees(item.unitPricePaise)}
                        </span>
                      </div>
                      <span className="font-semibold">₹{formatPaiseAsRupees(item.lineTotalPaise)}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-4">
                <div>
                  <p className="text-xs text-slate-500">{localeCfg.ui.totalLabel}</p>
                  <p className="font-bold">₹{formatPaiseAsRupees(parsed.subtotalPaise)}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">{localeCfg.ui.gstLabel}</p>
                  <p className="font-semibold">₹{formatPaiseAsRupees(parsed.taxPaise)}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">{localeCfg.ui.paidLabel}</p>
                  <p className="font-semibold text-emerald-700">
                    ₹{formatPaiseAsRupees(parsed.draft.paymentSplit.cashPaise + parsed.draft.paymentSplit.upiPaise)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">{localeCfg.ui.udhaarLabel}</p>
                  <p className="font-semibold text-amber-700">
                    ₹{formatPaiseAsRupees(parsed.draft.paymentSplit.udhaarPaise)}
                  </p>
                </div>
              </div>

              {parsed.draft.intent === "SALE" ||
              parsed.draft.intent === "PAYMENT" ||
              (parsed.draft.intent === "CORRECTION" &&
                (parsed.draft.items.length > 0 || parsed.subtotalPaise > 0)) ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Payment Split (Paid vs. Udhaar Remaining)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyPaymentSplit(parsed.subtotalPaise, 0)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                          parsed.draft.paymentSplit.udhaarPaise === 0 &&
                          parsed.draft.paymentSplit.cashPaise > 0 &&
                          parsed.draft.paymentSplit.upiPaise === 0
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        Full Cash
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPaymentSplit(0, parsed.subtotalPaise)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                          parsed.draft.paymentSplit.udhaarPaise === 0 &&
                          parsed.draft.paymentSplit.upiPaise > 0 &&
                          parsed.draft.paymentSplit.cashPaise === 0
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        Full UPI
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPaymentSplit(0, 0)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                          parsed.draft.paymentSplit.cashPaise === 0 &&
                          parsed.draft.paymentSplit.upiPaise === 0 &&
                          parsed.draft.paymentSplit.udhaarPaise > 0
                            ? "border-amber-600 bg-amber-600 text-white"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        Full Udhaar
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="block text-xs">
                      <span className="font-medium text-slate-600">Cash Paid (₹)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={Number((parsed.draft.paymentSplit.cashPaise / 100).toFixed(2))}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          const nextCash = Number.isFinite(val) && val >= 0 ? rupeesToPaise(val) : 0;
                          applyPaymentSplit(nextCash, parsed.draft.paymentSplit.upiPaise);
                        }}
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-semibold"
                      />
                    </label>
                    <label className="block text-xs">
                      <span className="font-medium text-slate-600">UPI Paid (₹)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={Number((parsed.draft.paymentSplit.upiPaise / 100).toFixed(2))}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          const nextUpi = Number.isFinite(val) && val >= 0 ? rupeesToPaise(val) : 0;
                          applyPaymentSplit(parsed.draft.paymentSplit.cashPaise, nextUpi);
                        }}
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-semibold"
                      />
                    </label>
                    <label className="block text-xs">
                      <span className="font-medium text-slate-600">Udhaar Due Date</span>
                      <input
                        type="date"
                        value={activeCart.dueDateIso}
                        onChange={(e) =>
                          updateActiveCart((prev) => ({
                            ...prev,
                            dueDateIso: e.target.value || getMonthEndIsoDate()
                          }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {[50, 100, 200, 500].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() =>
                            applyPaymentSplit(
                              parsed.draft.paymentSplit.cashPaise + rupeesToPaise(amt),
                              parsed.draft.paymentSplit.upiPaise
                            )
                          }
                          className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          +₹{amt} Cash
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => applyPaymentSplit(0, 0)}
                        className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-500 hover:bg-slate-100"
                      >
                        Reset Paid
                      </button>
                    </div>
                    {parsed.draft.paymentSplit.cashPaise + parsed.draft.paymentSplit.upiPaise >
                    parsed.subtotalPaise ? (
                      <span className="text-xs font-semibold text-emerald-700">
                        Change / Excess: ₹
                        {formatPaiseAsRupees(
                          parsed.draft.paymentSplit.cashPaise +
                            parsed.draft.paymentSplit.upiPaise -
                            parsed.subtotalPaise
                        )}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {parsed.warnings.length > 0 ? (
                <ul className="space-y-1 text-xs text-amber-800">
                  {parsed.warnings.map((w) => (
                    <li key={w}>• {w}</li>
                  ))}
                </ul>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {props.slots?.commitActionButton?.(bridge)}
                <Button
                  type="button"
                  onClick={handleOpenGenerateBill}
                  disabled={parsed.draft.items.length === 0 && parsed.subtotalPaise === 0}
                >
                  <FileText className="h-4 w-4" /> Generate Bill
                </Button>
                <Button type="button" variant="secondary" onClick={() => void handleSaveOfflineDraft()}>
                  <Database className="h-4 w-4" /> {localeCfg.ui.saveOfflineBtn}
                </Button>
                <Dialog>
                  <DialogTrigger asChild>
                    <Button type="button" variant="outline" onClick={() => void handleGenerateQr()}>
                      <QrCode className="h-4 w-4" /> {localeCfg.ui.showQrBtn}
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogTitle className="text-lg font-bold">Dynamic UPI Counter QR</DialogTitle>
                    <DialogDescription className="mt-1 text-sm text-slate-600">
                      Customer scans exact amount directly without manual typing.
                    </DialogDescription>
                    {qrUrl ? (
                      <div className="mt-4 flex flex-col items-center gap-2">
                        <img src={qrUrl} alt="UPI Payment QR" className="h-52 w-52 rounded-xl border border-slate-200" />
                      </div>
                    ) : null}
                  </DialogContent>
                </Dialog>
              </div>
              {saveNotice ? (
                <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                  {saveNotice}
                </p>
              ) : null}
            </section>
          ) : null}
        </TabsContent>

        <TabsContent value="offline" className="space-y-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">IndexedDB Offline Saved Bills &amp; Drafts (Dexie.js)</h2>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  await offlineCounterDb.pendingDrafts.clear();
                  await loadOfflineDrafts();
                }}
              >
                <Trash2 className="h-4 w-4" /> Clear All
              </Button>
            </div>
            {offlineDrafts.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">
                No offline drafts saved yet. Click Save to Offline Queue or Generate Bill on the Counter tab to inspect saved items here.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {offlineDrafts.map((row) => (
                  <div key={row.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">
                            {row.billNumber ?? `Draft #${row.id}`}
                          </span>
                          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                            Pending Sync
                          </span>
                          {row.customerName ? (
                            <span className="text-xs font-semibold text-slate-800">
                              Customer: {row.customerName}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-sm font-medium text-slate-900">{row.rawTranscript}</p>
                        {row.englishSummary ? (
                          <p className="text-xs text-slate-600">{row.englishSummary}</p>
                        ) : null}
                      </div>
                      <span className="text-xs text-slate-500">
                        {new Date(row.createdAt).toLocaleString("en-IN")}
                      </span>
                    </div>

                    {row.draft && row.draft.items.length > 0 ? (
                      <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                        {row.draft.items.map((item) => (
                          <div
                            key={`${row.id}-${item.skuId}-${item.quantityBase}`}
                            className="flex items-center justify-between px-3 py-1.5 text-xs"
                          >
                            <span>
                              <strong className="text-slate-900">{item.canonicalName}</strong>{" "}
                              <span className="text-slate-500">
                                ({item.quantityBase}{" "}
                                {item.unitLabel === "kg" || item.unitLabel === "g" ? "g" : item.unitLabel} @ ₹
                                {formatPaiseAsRupees(item.unitPricePaise)})
                              </span>
                            </span>
                            <span className="font-semibold text-slate-900">
                              ₹{formatPaiseAsRupees(item.lineTotalPaise)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {row.draft ? (
                      <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                        <span>
                          <strong>Total:</strong> ₹{formatPaiseAsRupees(row.subtotalPaise ?? 0)}
                        </span>
                        <span>
                          <strong>GST:</strong> ₹{formatPaiseAsRupees(row.taxPaise ?? 0)}
                        </span>
                        <span className="text-emerald-700">
                          <strong>Paid:</strong> ₹
                          {formatPaiseAsRupees(
                            row.draft.paymentSplit.cashPaise + row.draft.paymentSplit.upiPaise
                          )}
                        </span>
                        <span className="text-amber-700">
                          <strong>Udhaar:</strong> ₹{formatPaiseAsRupees(row.draft.paymentSplit.udhaarPaise)}
                        </span>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Legacy transcript-only entry (Key: {row.idempotencyKey.slice(0, 8)}...).
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {row.draft ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleInspectOfflineBill(row)}
                        >
                          <FileText className="h-3.5 w-3.5" /> View Bill
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => handleLoadOfflineIntoCounter(row)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Load to Counter
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          if (row.id !== undefined) {
                            await offlineCounterDb.pendingDrafts.delete(row.id);
                            await loadOfflineDrafts();
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="catalog" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-5">
            <div>
              <p className="font-semibold text-slate-900">Backend API Connectivity</p>
              <p className="text-xs text-slate-600">{apiHealth}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void handleCheckApiHealth()}>
              <RefreshCw className="h-4 w-4" /> Ping /api/v1/health
            </Button>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold text-slate-900">
              Seeded Catalog for {PRESET_LABELS[preset]} ({presetCatalog.length} SKUs)
            </h2>
            <div className="mt-3 divide-y divide-slate-100">
              {presetCatalog.map((item) => (
                <div key={item.skuId} className="flex items-center justify-between py-2 text-sm">
                  <div>
                    <p className="font-medium">{item.canonicalName}</p>
                    <p className="text-xs text-slate-500">
                      {item.skuType.toUpperCase()} · Aliases: {item.aliases.join(", ")}
                    </p>
                  </div>
                  <span className="font-semibold">
                    ₹{formatPaiseAsRupees(item.sellPricePaise)} / {item.unitLabel}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <BillPreviewDialog
        bill={previewBill}
        onClose={() => setPreviewBill(null)}
        {...(shopContext?.upiVpa ? { upiVpa: shopContext.upiVpa } : {})}
        {...(shopContext?.shopName ? { shopName: shopContext.shopName } : {})}
        {...(!previewIsFromOffline && props.onCommitBill
          ? {
              onCommitAndSave: async (bill) => {
                try {
                  await props.onCommitBill?.(bill, bridge);
                  setPreviewBill(null);
                } catch {
                  // Keep dialog open so the operator sees the validation/network error
                }
              }
            }
          : {})}
        {...(!previewIsFromOffline
          ? {
              onSaveOffline: async (bill) => {
                await handleSaveOfflineDraft(bill);
                setPreviewBill(null);
              }
            }
          : {})}
      />
    </main>
  );
}
