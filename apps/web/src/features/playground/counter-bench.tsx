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
import { AlertTriangle, CheckCircle2, Database, ExternalLink, FileText, Languages, MessageSquareText, Mic, MicOff, Plus, QrCode, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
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
import { getAuthSession } from "../../lib/api-client";
import { offlineCounterDb, type HoldCartState, type OfflinePendingDraft } from "../../lib/offline-db";
import { useVoiceInput } from "../../lib/use-voice-input";
import { VoiceStrip } from "../../components/voice-strip";
import { generateUpiQrDataUrl } from "../../lib/upi-qr";
import { getFeatureLabels } from "../../messages/feature-translations";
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
  const fl = getFeatureLabels(locale);

  const [preset, setPreset] = useState<StorePreset>(shopContext?.preset ?? "kirana");
  const [carts, setCarts] = useState<HoldCartState[]>(() => {
    const initialSample = shopContext ? "" : (SAMPLE_UTTERANCES[0] ?? "");
    const initialParsed = initialSample
      ? parseSandboxUtterance(initialSample, "kirana", undefined, injectedCatalogContext)
      : null;
    return [
      {
        id: "cart-1",
        label: "Cart 1",
        transcript: initialSample,
        parsed: initialParsed,
        selectedCustomer:
          initialParsed && initialParsed.candidateCustomers.length === 1
            ? (initialParsed.candidateCustomers[0] ?? null)
            : null,
        dueDateIso: getMonthEndIsoDate(),
        source: "browser"
      }
    ];
  });
  const [activeCartId, setActiveCartId] = useState("cart-1");
  const [activeTab, setActiveTab] = useState<"counter" | "offline" | "catalog">("counter");
  const [speechStatus, setSpeechStatus] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [parsingDraft, setIsParsing] = useState(false);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflinePendingDraft[]>([]);
  const [previewBill, setPreviewBill] = useState<GeneratedBill | null>(null);
  const [previewIsFromOffline, setPreviewIsFromOffline] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [apiHealth, setApiHealth] = useState<string>("Not checked yet");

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
        if (data.draft.ambiguousFields.some((field) =>
          field !== "customerId" || activeCartRef.current.selectedCustomer === null
        )) {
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
        needsSpeechReview: false,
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
      setSpeechStatus(null);
      setIsParsing(true);
      try {
        const sessionToken = getAuthSession()?.token;
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (sessionToken) {
          headers["Authorization"] = `Bearer ${sessionToken}`;
        }
        const useDbCandidates = Boolean(shopContext?.shopId && sessionToken);
        const res = await fetch(`${API_URL}/api/v1/voice/parse`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            transcript: textToParse,
            preset: targetPreset,
            languageCode: localeCfg.speechLang,
            ...(shopContext?.shopId ? { shopId: shopContext.shopId } : {}),
            ...(currentParsed ? { activeResult: currentParsed } : {}),
            ...(!useDbCandidates && injectedCatalogContext?.catalog
              ? { catalog: injectedCatalogContext.catalog }
              : {}),
            ...(!useDbCandidates && injectedCatalogContext?.customers
              ? { customers: injectedCatalogContext.customers }
              : {})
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

  const voice = useVoiceInput({
    config: localeCfg,
    context: `${workspaceStorageKey}:${activeCartId}:${preset}:${activeTab}`,
    onText(text, review) {
      setSpeechStatus(null);
      // Confident transcripts can still substitute a different amount or unit.
      if (review || voice.mode === "hindi-hinglish") {
        updateActiveCart(prev => ({ ...prev, transcript: text, needsSpeechReview: true }));
      } else {
        void runParse(text, preset);
      }
    }
  });
  const isListening = voice.phase === "recording";
  const isParsing = parsingDraft || voice.phase === "transcribing" || voice.phase === "starting";
  const busy = isListening || isParsing;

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
      const localResult = parseSandboxUtterance(
        row.rawTranscript,
        row.preset ?? preset,
        undefined,
        injectedCatalogContext
      );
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
    const resolvedVpa = shopContext ? shopContext.upiVpa : "munimji-sandbox@upi";
    if (!resolvedVpa) {
      setSpeechStatus("Configure your Shop UPI VPA in Settings to generate live payment QR.");
      setQrUrl(null);
      return;
    }
    const dataUrl = await generateUpiQrDataUrl({
      vpa: resolvedVpa,
      payeeName: shopContext?.shopName ?? "M.U.N.I.M.J.I. Sandbox",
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
        const unitBaseQty = Math.max(1, sku.baseMultiplier);
        const addQty = Math.max(1, sku.quantityBaseToAdd ?? (sku.skuType === "loose" ? unitBaseQty : 1));
        const nextItems = [...baseResult.draft.items];
        const existingIdx = nextItems.findIndex((i) => i.skuId === sku.skuId);
        if (existingIdx >= 0) {
          const existing = nextItems[existingIdx]!;
          const itemBaseMult = Math.max(1, existing.baseMultiplier ?? unitBaseQty);
          const nextQty = existing.quantityBase + addQty;
          nextItems[existingIdx] = {
            ...existing,
            quantityBase: nextQty,
            lineTotalPaise: Math.max(0, Math.round((nextQty * existing.unitPricePaise) / itemBaseMult))
          };
        } else {
          nextItems.push({
            skuId: sku.skuId,
            canonicalName: sku.canonicalName,
            quantityBase: addQty,
            unitLabel: sku.unitLabel,
            unitPricePaise: sku.sellPricePaise,
            lineTotalPaise: Math.max(0, Math.round((addQty * sku.sellPricePaise) / unitBaseQty)),
            confidence: 1,
            baseMultiplier: unitBaseQty,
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

  const adjustCartItemQty = useCallback(
    (skuId: string, nextQtyBase: number, lineIndex?: number) => {
      updateActiveCart((prev) => {
        const baseResult = prev.parsed;
        if (!baseResult) return prev;
        const selected = (sku: string, index: number) => sku === skuId && (lineIndex === undefined || index === lineIndex);
        const nextItems =
          nextQtyBase <= 0
            ? baseResult.draft.items.filter((i, index) => !selected(i.skuId, index))
            : baseResult.draft.items.map((item, index) => {
                if (!selected(item.skuId, index)) return item;
                const mult = Math.max(1, item.baseMultiplier ?? 1);
                return {
                  ...item,
                  quantityBase: nextQtyBase,
                  lineTotalPaise: Math.max(0, Math.round((nextQtyBase * item.unitPricePaise) / mult))
                };
              });
        const nextSubtotal = nextItems.reduce((sum, i) => sum + i.lineTotalPaise, 0);
        const nextTax = nextItems.reduce(
          (sum, i) => sum + splitMrpInclusiveTax(i.lineTotalPaise, i.gstPercent ?? 0).taxPaise,
          0
        );
        const origCash = baseResult.draft.paymentSplit.cashPaise;
        const origUpi = baseResult.draft.paymentSplit.upiPaise;
        const origUdhaar = baseResult.draft.paymentSplit.udhaarPaise;
        const nextCash = origUpi === 0 && origUdhaar === 0 ? nextSubtotal : Math.min(origCash, nextSubtotal);
        const nextUpi = origUpi > 0 && !origCash && !origUdhaar ? nextSubtotal : Math.min(origUpi, nextSubtotal - nextCash);
        const nextUdhaar = Math.max(0, nextSubtotal - nextCash - nextUpi);
        const nextDraft = {
          ...baseResult.draft,
          items: nextItems,
          paymentSplit: { cashPaise: nextCash, upiPaise: nextUpi, udhaarPaise: nextUdhaar }
        };
        return {
          ...prev,
          parsed: {
            ...baseResult,
            draft: nextDraft,
            subtotalPaise: nextSubtotal,
            taxPaise: nextTax,
            englishSummary: buildEnglishSummary(nextDraft, nextSubtotal)
          }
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
    adjustCartItemQty,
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
  const hasAmbiguity = parsed?.draft.ambiguousFields.some(
    (field) => field !== "customerId" || resolvedCustomer === null
  );
  const needsEdit = parsed?.draft.ambiguousFields.includes("unresolvedItem");
  const edited = parsed && activeCart.transcript.trim() !== parsed.draft.rawTranscript.trim();
  const blockBilling = Boolean(activeCart.needsSpeechReview || edited || hasAmbiguity || busy);
  const canParse = !isParsing && !isListening && Boolean(activeCart.transcript.trim());
  const presetCatalog = getCatalogForPreset(preset);

  if (!isHydrated) {
    return (
      <main
        className={
          mode === "embedded"
            ? "mx-auto flex w-full flex-col gap-5 px-4 py-6 sm:px-6"
            : "mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6"
        }
        suppressHydrationWarning
      >
        <h1 className="text-2xl font-extrabold tracking-tight text-stone-950">{t("title")}</h1>
        <p className="text-sm text-stone-600">{localeCfg.ui.subtitle}</p>
      </main>
    );
  }

  return (
    <main
      className={
        mode === "embedded"
          ? "mx-auto flex w-full flex-col gap-5 px-4 py-5 sm:px-6"
          : "mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6"
      }
      suppressHydrationWarning
    >
      {mode === "standalone" ? (
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight text-stone-950">{t("title")}</h1>
            <p className="mt-0.5 text-sm text-stone-600">{localeCfg.ui.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-10 items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-2.5">
              <Languages className="h-4 w-4 text-stone-500" />
              <select
                aria-label="App and voice language"
                value={locale}
                onChange={(e) => {
                  handleSelectLocale(e.target.value as AppLocale);
                }}
                className="bg-transparent text-sm font-semibold focus:outline-none"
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
              className="h-10 rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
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
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-50"
            >
              Scalar API Docs <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </header>
      ) : null}

      <Tabs
        value={mode === "embedded" ? "counter" : activeTab}
        onValueChange={(v) => setActiveTab(v as "counter" | "offline" | "catalog")}
        className="w-full"
      >
        {mode === "standalone" ? (
          <TabsList>
            <TabsTrigger value="counter">{localeCfg.ui.counterTab}</TabsTrigger>
            <TabsTrigger value="offline">
              {localeCfg.ui.offlineTab} ({offlineDrafts.length})
            </TabsTrigger>
            <TabsTrigger value="catalog">{localeCfg.ui.catalogTab}</TabsTrigger>
          </TabsList>
        ) : null}

        <TabsContent value="counter" className={mode === "embedded" ? "mt-0" : "mt-4"}>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {/* LEFT PANE: Hold Carts + Signature Voice Command Stage + Quick-Tap Shelf */}
            <div className="space-y-5 lg:col-span-7">
              {/* Multi-cart hold rail */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {carts.map((cart) => {
                    const isActive = cart.id === activeCartId;
                    const itemCount = cart.parsed?.draft.items.length ?? 0;
                    return (
                      <button
                        key={cart.id}
                        type="button"
                        disabled={busy}
                        aria-pressed={isActive}
                        onClick={() => setActiveCartId(cart.id)}
                        className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl px-3.5 text-sm font-semibold transition-all active:scale-[0.985] ${
                          isActive
                            ? "bg-stone-900 text-white shadow-xs"
                            : "border border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50"
                        }`}
                      >
                        <span>{cart.label}</span>
                        {itemCount > 0 ? (
                          <span
                            className={`vk-mono-num rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                              isActive
                                ? "bg-emerald-500/20 text-emerald-200"
                                : "bg-stone-100 text-stone-600"
                            }`}
                          >
                            {itemCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                  <Button variant="outline" size="sm" disabled={busy} onClick={handleHoldNewCart} className="h-10">
                    <Plus className="h-4 w-4" /> {localeCfg.ui.holdCartBtn}
                  </Button>
                </div>

                {saveNotice ? (
                  <div
                    role="status"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900"
                  >
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    <span>{saveNotice}</span>
                  </div>
                ) : null}
              </div>

              {/* Signature Voice Command Stage */}
              <section aria-label={locale === "hi" ? "ऑर्डर" : "Order entry"} className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-[0_2px_12px_-4px_rgba(28,25,23,0.06)]">
                <VoiceStrip input={voice} locale={locale} busy={parsingDraft} />

                {/* Primary Controls + Live Transcript Well */}
                <div className="space-y-4 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="counter-transcript" className="text-lg font-bold tracking-tight text-[#123d34]">
                      {locale === "hi" ? "ऑर्डर बोलें या लिखें" : locale === "en" ? "Speak or type an order" : localeCfg.ui.speakBtn}
                    </label>
                    {activeCart.transcript && !busy && (
                      <button type="button" className="min-h-10 rounded-lg px-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50"
                        onClick={() => { const field = document.querySelector<HTMLTextAreaElement>("#counter-transcript"); field?.focus(); field?.select(); }}>
                        {locale === "hi" ? "पूरा टेक्स्ट चुनें" : "Select all"}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
                    <div className="relative flex shrink-0 items-center justify-center sm:w-36">
                      {isListening ? (
                        <span
                          aria-hidden="true"
                          className="vk-ring-ripple pointer-events-none absolute inset-0 rounded-2xl border-2 border-red-400"
                        />
                      ) : null}
                      <Button
                        type="button"
                        size="lg"
                        variant={isListening ? "destructive" : "default"}
                        disabled={isParsing && !isListening}
                        aria-pressed={isListening}
                        onClick={() => { setSpeechStatus(null); void voice.toggle(); }}
                        className="relative h-14 w-full rounded-xl text-base font-bold tracking-tight sm:h-full"
                      >
                        {isListening ? (
                          <MicOff className="h-5 w-5" />
                        ) : (
                          <Mic className="h-5 w-5" />
                        )}
                        {isListening ? localeCfg.ui.stopBtn : localeCfg.ui.speakBtn}
                      </Button>
                    </div>

                    <div className="relative flex-1">
                      <textarea
                        id="counter-transcript"
                        aria-invalid={Boolean(needsEdit && !edited)}
                        aria-describedby="counter-feedback"
                        readOnly={isParsing || isListening}
                        rows={3}
                        aria-label={locale === "hi" ? "बोला या टाइप किया गया ऑर्डर" : "Voice or typed transcript"}
                        value={voice.interim || activeCart.transcript}
                        onChange={(e) => {
                          const value = e.currentTarget.value;
                          voice.clearFeedback();
                          updateActiveCart(prev => ({ ...prev, transcript: value }));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            if (canParse) {
                              void runParse(activeCart.transcript, preset);
                            }
                          }
                        }}
                        placeholder={localeCfg.ui.placeholder}
                        className="block min-h-20 w-full resize-y rounded-xl border border-stone-300 bg-white px-4 py-3 text-base font-medium text-stone-950 placeholder:text-stone-500 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 aria-invalid:border-amber-600 aria-invalid:bg-amber-50"
                      />
                    </div>
                  </div>

                  {activeCart.needsSpeechReview && !busy ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                      <p className="mb-2 text-sm font-semibold text-amber-950">
                        {locale === "hi" ? "सुधारने के लिए शब्द चुनें" : "Select a word to correct it"}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {Array.from(activeCart.transcript.matchAll(/\S+/gu), match => (
                          <button key={match.index} type="button"
                            className="min-h-11 rounded-lg border border-amber-200 bg-white px-2.5 font-medium text-stone-900 hover:border-amber-600"
                            onClick={() => {
                              const field = document.querySelector<HTMLTextAreaElement>("#counter-transcript");
                              field?.focus();
                              field?.setSelectionRange(match.index, match.index + match[0].length);
                            }}>{match[0]}</button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div id="counter-feedback" role="status" className="min-w-0 flex-1 text-sm">
                      {activeCart.needsSpeechReview ? (
                        <label htmlFor="counter-transcript" className="block cursor-text font-semibold text-amber-900">
                          {locale === "hi" ? "मात्रा और रकम जाँचें, फिर ड्राफ्ट बनाएं।" : "Check the quantities and amount before creating the draft."}
                        </label>
                      ) : edited || (needsEdit && parsed) ? (
                        <label htmlFor="counter-transcript" className="flex cursor-text items-start gap-2 font-medium text-amber-900">
                          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                          <span className="break-words">
                            {edited ? (locale === "hi" ? "बदलाव देखने के लिए फिर से ड्राफ्ट बनाएं" : "Update the draft to apply your edits")
                              : parsed.warnings.filter((w) => w.startsWith("Check item")).join(" · ")}
                          </span>
                        </label>
                      ) : parsed && parsed.draft.items.length > 0 ? (
                        <a href="#counter-receipt" className="inline-flex items-center gap-2 rounded-lg px-2 py-1 font-medium text-emerald-900 hover:bg-emerald-50">
                          {localeCfg.ui.totalLabel}
                          <strong className="text-lg tabular-nums">₹{formatPaiseAsRupees(parsed.subtotalPaise)}</strong>
                          <span aria-hidden="true">↓</span>
                        </a>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ink"
                      disabled={!canParse}
                      onClick={() => void runParse(activeCart.transcript, preset)}
                      className="h-11 w-full gap-3 px-5 sm:w-auto"
                    >
                      {isParsing ? fl.counter.parsingIntent : localeCfg.ui.parseBtn}
                      <kbd aria-hidden="true" className="hidden rounded border border-white/30 px-1.5 sm:inline">↵</kbd>
                    </Button>
                  </div>
                  {voice.notice || speechStatus ? (
                    <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
                      {voice.notice || speechStatus}
                    </p>
                  ) : null}

                  <details className="border-t border-stone-100 pt-2">
                    <summary className="cursor-pointer rounded-md py-1 text-sm font-semibold text-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-700">
                      {locale === "hi" ? "बोलने के उदाहरण" : locale === "en" ? "Try a sample order" : fl.counter.testSampleBtn}
                    </summary>
                    <fieldset disabled={busy} className="mt-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void runParse(localeCfg.sampleUtterance, preset)}
                        className="cursor-pointer rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-900 transition-colors hover:bg-emerald-100 active:scale-[0.985]"
                      >
                        {fl.counter.testSampleBtn}
                      </button>
                      {SAMPLE_UTTERANCES.map((sample, idx) => {
                        const sampleTags = [
                          fl.counter.sampleSale,
                          fl.counter.sampleUdhaar,
                          fl.counter.sampleExpense,
                          fl.counter.sampleEdit
                        ];
                        return (
                          <button
                            key={sample}
                            type="button"
                            title={sample}
                            onClick={() => void runParse(sample, preset)}
                            className="cursor-pointer rounded-lg border border-stone-200 bg-[#F7F6F2] px-2.5 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:border-stone-300 hover:bg-stone-100 active:scale-[0.985]"
                          >
                            {sampleTags[idx] ?? `Sample ${idx + 1}`}
                          </button>
                        );
                      })}
                      <Link
                        href="/qa"
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-bold text-emerald-800 transition-colors hover:bg-emerald-50"
                      >
                        <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                        {fl.counter.askQaShortcut} →
                      </Link>
                    </div>

                    </fieldset>
                  </details>
                </div>
              </section>

              {/* Quick-Tap Counter Shelf */}
              <div inert={busy}>{props.slots?.quickTapCatalog?.(bridge)}</div>
            </div>

            {/* RIGHT PANE: Pinned Live Thermal Draft Confirmation Slip */}
            <div id="counter-receipt" inert={Boolean(busy || edited || activeCart.needsSpeechReview)}
              className="scroll-mt-36 inert:opacity-55 lg:col-span-5 lg:sticky lg:top-28">
              {parsed ? (
                <section className="overflow-hidden rounded-t-2xl border border-stone-200 bg-white shadow-[0_8px_28px_-8px_rgba(28,25,23,0.12)]">
                  {/* Dark Ink Thermal Header Bar */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-white ${
                      resolvedCustomer?.riskTier === "RED"
                        ? "bg-red-950"
                        : hasAmbiguity
                          ? "bg-amber-950"
                          : "bg-stone-950"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {hasAmbiguity || resolvedCustomer?.riskTier === "RED" ? (
                        <AlertTriangle className="h-4 w-4 text-amber-400" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      )}
                      <span className="text-sm font-bold tracking-tight">
                        {fl.counter.draftCardPrefix} · {fl.intents[parsed.draft.intent]}
                      </span>
                    </div>
                    <span className="vk-mono-num rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-stone-200">
                      {activeCart.source === "api" ? fl.counter.engineLive : fl.counter.engineOffline}
                    </span>
                  </div>

                  <div className="space-y-4 p-4 sm:p-5">
                    {/* Interpreted Summary & Phonetics */}
                    <details className="space-y-1 rounded-xl bg-stone-50 px-3.5 py-2.5 text-sm text-stone-700">
                      <summary className="cursor-pointer font-semibold">{localeCfg.ui.translatedLabel}</summary>
                      <p>{parsed.englishSummary}</p>
                      {parsed.normalizedTranscript ? (
                        <p className="vk-mono-num text-[11px] text-stone-500">
                          {fl.counter.phoneticLabel}: {parsed.normalizedTranscript}
                        </p>
                      ) : null}
                    </details>

                    {/* Customer Disambiguation Strip */}
                    {parsed.candidateCustomers.length > 0 ? (
                      <div className="space-y-1.5">
                        <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
                          {fl.counter.customerMatchTitle}{" "}
                          {parsed.draft.ambiguousFields.includes("customerId") ? fl.counter.tapToDisambiguate : ""}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {parsed.candidateCustomers.map((cust) => (
                            <button
                              key={cust.customerId}
                              type="button"
                              onClick={() => selectCandidateCustomer(cust)}
                              className={`vk-mono-num cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all active:scale-[0.985] ${
                                resolvedCustomer?.customerId === cust.customerId
                                  ? "border-stone-900 bg-stone-900 text-white"
                                  : "border-stone-300 bg-[#F7F6F2] text-stone-800 hover:bg-stone-100"
                              }`}
                            >
                              {cust.displayName} · {fl.counter.prevLabel} ₹
                              {formatPaiseAsRupees(cust.previousBalancePaise)}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {props.slots?.customerRiskBanner?.(resolvedCustomer, parsed.draft.paymentSplit.udhaarPaise)}
                    {parsed.draft.intent === "QUERY" ? props.slots?.queryResultCard?.(bridge) : null}
                    {parsed.draft.intent === "EXPENSE" ? props.slots?.expenseConfirmCard?.(bridge) : null}

                    {/* Itemized Receipt Rows */}
                    {parsed.draft.items.length > 0 ? (
                      <div className="divide-y divide-stone-100 overflow-hidden rounded-xl border border-stone-200 bg-white">
                        {parsed.draft.items.map((item, index) => {
                          const step = Math.max(1, item.baseMultiplier ?? 1);
                          return (
                            <div
                              key={`${item.skuId}-${index}`}
                              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3.5 py-3 text-sm"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="break-words font-semibold text-stone-950">
                                  {item.canonicalName}
                                </p>
                                <p className="vk-mono-num text-xs text-stone-600">
                                  <strong className="text-sm text-emerald-900">
                                    {item.quantityBase / step} {item.unitLabel}
                                  </strong>{" "}
                                  @ ₹{formatPaiseAsRupees(item.unitPricePaise)} / {item.unitLabel}
                                </p>
                              </div>
                              <div className="col-span-2 row-start-2 flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Decrease ${item.canonicalName}`}
                                  disabled={item.quantityBase <= step}
                                  onClick={() => adjustCartItemQty(item.skuId, item.quantityBase - step, index)}
                                  className="flex size-10 items-center justify-center rounded-lg border border-stone-200 bg-stone-50 text-xs font-bold text-stone-700 hover:bg-stone-100"
                                >
                                  −
                                </button>
                                <input
                                  key={item.quantityBase}
                                  type="number" inputMode={step === 1 ? "numeric" : "decimal"}
                                  aria-label={`${item.canonicalName} (${item.unitLabel})`}
                                  defaultValue={item.quantityBase / step} min={1 / step} step={1 / step} max={99999}
                                  onKeyDown={e => {
                                    if (e.key === "Escape") e.currentTarget.value = String(item.quantityBase / step);
                                    if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                                  }}
                                  onBlur={e => {
                                    const input = e.currentTarget;
                                    if (!input.value || !input.checkValidity()) {
                                      input.value = String(item.quantityBase / step);
                                      return;
                                    }
                                    const qty = Math.round(input.valueAsNumber * step);
                                    if (qty !== item.quantityBase) adjustCartItemQty(item.skuId, qty, index);
                                  }}
                                  className="h-11 w-24 rounded-lg border border-stone-300 bg-white px-2 text-center text-base font-semibold"
                                />
                                <button
                                  type="button"
                                  aria-label={`Increase ${item.canonicalName}`}
                                  onClick={() => adjustCartItemQty(item.skuId, item.quantityBase + step, index)}
                                  className="flex size-10 items-center justify-center rounded-lg border border-stone-200 bg-stone-50 text-xs font-bold text-stone-700 hover:bg-stone-100"
                                >
                                  +
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Remove ${item.canonicalName}`}
                                  onClick={() => adjustCartItemQty(item.skuId, 0, index)}
                                  className="flex size-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-xs font-bold text-red-700 hover:bg-red-100"
                                >
                                  ×
                                </button>
                              </div>
                              <span className="vk-mono-num shrink-0 font-bold text-stone-950">
                                ₹{formatPaiseAsRupees(item.lineTotalPaise)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    {/* 4-Metric Financial Strip */}
                    <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-stone-200/80 bg-[#F7F6F2] p-3 sm:grid-cols-4">
                      <div className="flex flex-col justify-between">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                          {localeCfg.ui.totalLabel}
                        </p>
                        <p className="vk-mono-num mt-1 text-base font-extrabold text-stone-950">
                          ₹{formatPaiseAsRupees(parsed.subtotalPaise)}
                        </p>
                      </div>
                      <div className="flex flex-col justify-between">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                          {localeCfg.ui.gstLabel}
                        </p>
                        <p className="vk-mono-num mt-1 text-sm font-semibold text-stone-700">
                          ₹{formatPaiseAsRupees(parsed.taxPaise)}
                        </p>
                      </div>
                      <div className="flex flex-col justify-between">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                          {localeCfg.ui.paidLabel}
                        </p>
                        <p className="vk-mono-num mt-1 text-sm font-bold text-emerald-700">
                          ₹{formatPaiseAsRupees(parsed.draft.paymentSplit.cashPaise + parsed.draft.paymentSplit.upiPaise)}
                        </p>
                      </div>
                      <div className="flex flex-col justify-between">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                          {localeCfg.ui.udhaarLabel}
                        </p>
                        <p className="vk-mono-num mt-1 text-sm font-bold text-amber-700">
                          ₹{formatPaiseAsRupees(parsed.draft.paymentSplit.udhaarPaise)}
                        </p>
                      </div>
                    </div>

                    {/* Payment Split & Cash Keycaps */}
                    {parsed.draft.intent === "SALE" ||
                    parsed.draft.intent === "PAYMENT" ||
                    (parsed.draft.intent === "CORRECTION" &&
                      (parsed.draft.items.length > 0 || parsed.subtotalPaise > 0)) ? (
                      <div className="space-y-3 rounded-xl border border-stone-200 bg-[#FAF9F6] p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-stone-600">
                            {fl.counter.paymentSplitTitle}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => applyPaymentSplit(parsed.subtotalPaise, 0)}
                              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all active:scale-[0.98] ${
                                parsed.draft.paymentSplit.udhaarPaise === 0 &&
                                parsed.draft.paymentSplit.cashPaise > 0 &&
                                parsed.draft.paymentSplit.upiPaise === 0
                                  ? "border-emerald-700 bg-emerald-700 text-white"
                                  : "border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
                              }`}
                            >
                              {fl.counter.fullCash}
                            </button>
                            <button
                              type="button"
                              onClick={() => applyPaymentSplit(0, parsed.subtotalPaise)}
                              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all active:scale-[0.98] ${
                                parsed.draft.paymentSplit.udhaarPaise === 0 &&
                                parsed.draft.paymentSplit.upiPaise > 0 &&
                                parsed.draft.paymentSplit.cashPaise === 0
                                  ? "border-emerald-700 bg-emerald-700 text-white"
                                  : "border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
                              }`}
                            >
                              {fl.counter.fullUpi}
                            </button>
                            <button
                              type="button"
                              onClick={() => applyPaymentSplit(0, 0)}
                              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all active:scale-[0.98] ${
                                parsed.draft.paymentSplit.cashPaise === 0 &&
                                parsed.draft.paymentSplit.upiPaise === 0 &&
                                parsed.draft.paymentSplit.udhaarPaise > 0
                                  ? "border-amber-700 bg-amber-700 text-white"
                                  : "border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
                              }`}
                            >
                              {fl.counter.fullUdhaar}
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                          <label className="block text-xs">
                            <span className="font-semibold text-stone-600">
                              {fl.counter.cashPaidLabel}
                            </span>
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
                              className="vk-mono-num mt-1 h-10 w-full rounded-xl border border-stone-300 bg-white px-2.5 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
                            />
                          </label>
                          <label className="block text-xs">
                            <span className="font-semibold text-stone-600">
                              {fl.counter.upiPaidLabel}
                            </span>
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
                              className="vk-mono-num mt-1 h-10 w-full rounded-xl border border-stone-300 bg-white px-2.5 text-sm font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
                            />
                          </label>
                          <label className="block text-xs">
                            <span className="font-semibold text-stone-600">
                              {fl.counter.dueDateLabel}
                            </span>
                            <input
                              type="date"
                              value={activeCart.dueDateIso}
                              onChange={(e) =>
                                updateActiveCart((prev) => ({
                                  ...prev,
                                  dueDateIso: e.target.value || getMonthEndIsoDate()
                                }))
                              }
                              className="vk-mono-num mt-1 h-10 w-full rounded-xl border border-stone-300 bg-white px-2 text-xs font-semibold text-stone-900 focus:border-emerald-700 focus:outline-none"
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
                                className="vk-mono-num cursor-pointer rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-bold text-stone-700 shadow-[0_1px_0_rgba(28,25,23,0.06)] transition-all hover:bg-stone-100 active:translate-y-px"
                              >
                                +₹{amt}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => applyPaymentSplit(0, 0)}
                              className="cursor-pointer rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-500 hover:bg-stone-100"
                            >
                              {fl.counter.resetBtn}
                            </button>
                          </div>
                          {parsed.draft.paymentSplit.cashPaise + parsed.draft.paymentSplit.upiPaise >
                          parsed.subtotalPaise ? (
                            <span className="vk-mono-num text-xs font-bold text-emerald-700">
                              {fl.counter.changeLabel}: ₹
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
                      <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                        {parsed.warnings.map((w) => (
                          <li key={w}>• {w}</li>
                        ))}
                      </ul>
                    ) : null}

                    <div inert={blockBilling} className="space-y-2.5 border-t border-stone-200 pt-3 inert:opacity-50">
                      {props.slots?.commitActionButton?.(bridge)}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <Button
                          type="button"
                          variant="ink"
                          size="sm"
                          onClick={handleOpenGenerateBill}
                          disabled={parsed.draft.items.length === 0 && parsed.subtotalPaise === 0}
                          className="h-auto min-h-[42px] py-2 text-center leading-tight"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0" /> {fl.counter.generateBillBtn}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleSaveOfflineDraft()}
                          className="h-auto min-h-[42px] py-2 text-center leading-tight"
                        >
                          <Database className="h-3.5 w-3.5 shrink-0" /> {localeCfg.ui.saveOfflineBtn}
                        </Button>
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => void handleGenerateQr()}
                              className="h-auto min-h-[42px] py-2 text-center leading-tight"
                            >
                              <QrCode className="h-3.5 w-3.5 shrink-0" /> {localeCfg.ui.showQrBtn}
                            </Button>
                          </DialogTrigger>
                          <DialogContent>
                            <DialogTitle className="text-lg font-bold text-stone-950">
                              {localeCfg.ui.showQrBtn}
                            </DialogTitle>
                            <DialogDescription className="mt-1 text-sm text-stone-600">
                              {fl.counter.scanUpiToPay}
                            </DialogDescription>
                            {qrUrl ? (
                              <div className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-stone-200 bg-[#F7F6F2] p-5">
                                <img
                                  src={qrUrl}
                                  alt="UPI Payment QR"
                                  className="h-52 w-52 rounded-xl border border-stone-200 bg-white p-2"
                                />
                              </div>
                            ) : null}
                          </DialogContent>
                        </Dialog>
                      </div>
                    </div>
                  </div>
                  <div className="vk-thermal-edge h-2 w-full bg-stone-200/70" aria-hidden="true" />
                </section>
              ) : (
                <section className="rounded-2xl border border-dashed border-stone-300 bg-white/75 p-6 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-stone-200 bg-[#F7F6F2] text-emerald-700">
                    <FileText className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="mt-3 text-base font-bold text-stone-900">
                    {fl.counter.emptySlipTitle}
                  </h2>
                  <p className="mt-1 text-sm text-stone-600">
                    {fl.counter.emptySlipSubtitle}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void runParse(SAMPLE_UTTERANCES[1] ?? "", preset)}
                    >
                      {fl.counter.tryUdhaarDemo}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void runParse("Aaj galla mein kitna cash hona chahiye", preset)}
                    >
                      {fl.counter.tryPrivateQuery}
                    </Button>
                  </div>
                </section>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="offline" className="space-y-3">
          <div className="rounded-2xl border border-stone-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-stone-950">
                IndexedDB Offline Saved Bills &amp; Drafts (Dexie.js)
              </h2>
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
              <p className="mt-3 text-sm text-stone-500">
                No offline drafts saved yet. Click Save to Offline Queue or Generate Bill on the Counter tab to inspect saved items here.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {offlineDrafts.map((row) => (
                  <div
                    key={row.id}
                    className="space-y-3 rounded-xl border border-stone-200 bg-[#F7F6F2] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="vk-mono-num rounded-md bg-stone-900 px-2 py-0.5 text-xs font-semibold text-white">
                            {row.billNumber ?? `Draft #${row.id}`}
                          </span>
                          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                            Pending Sync
                          </span>
                          {row.customerName ? (
                            <span className="text-xs font-semibold text-stone-800">
                              Customer: {row.customerName}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-sm font-medium text-stone-900">{row.rawTranscript}</p>
                        {row.englishSummary ? (
                          <p className="text-xs text-stone-600">{row.englishSummary}</p>
                        ) : null}
                      </div>
                      <span className="vk-mono-num text-xs text-stone-500">
                        {new Date(row.createdAt).toLocaleString("en-IN")}
                      </span>
                    </div>

                    {row.draft && row.draft.items.length > 0 ? (
                      <div className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
                        {row.draft.items.map((item) => (
                          <div
                            key={`${row.id}-${item.skuId}-${item.quantityBase}`}
                            className="flex items-center justify-between px-3 py-1.5 text-xs"
                          >
                            <span>
                              <strong className="text-stone-900">{item.canonicalName}</strong>{" "}
                              <span className="text-stone-500">
                                ({item.quantityBase}{" "}
                                {item.unitLabel === "kg" || item.unitLabel === "g" ? "g" : item.unitLabel} @ ₹
                                {formatPaiseAsRupees(item.unitPricePaise)})
                              </span>
                            </span>
                            <span className="vk-mono-num font-semibold text-stone-900">
                              ₹{formatPaiseAsRupees(item.lineTotalPaise)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {row.draft ? (
                      <div className="vk-mono-num flex flex-wrap gap-4 text-xs text-stone-700">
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
                      <p className="text-xs text-stone-500">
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
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white p-5">
            <div>
              <p className="font-bold text-stone-950">Backend API Connectivity</p>
              <p className="text-xs text-stone-600">{apiHealth}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void handleCheckApiHealth()}>
              <RefreshCw className="h-4 w-4" /> Ping /api/v1/health
            </Button>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-5">
            <h2 className="font-bold text-stone-950">
              Seeded Catalog for {PRESET_LABELS[preset]} ({presetCatalog.length} SKUs)
            </h2>
            <div className="mt-3 divide-y divide-stone-100">
              {presetCatalog.map((item) => (
                <div key={item.skuId} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <p className="font-semibold text-stone-900">{item.canonicalName}</p>
                    <p className="text-xs text-stone-500">
                      {item.skuType.toUpperCase()} · Aliases: {item.aliases.join(", ")}
                    </p>
                  </div>
                  <span className="vk-mono-num font-bold text-stone-900">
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
        locale={locale}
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
