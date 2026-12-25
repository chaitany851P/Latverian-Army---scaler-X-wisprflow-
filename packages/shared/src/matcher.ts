import Fuse from "fuse.js";
import { normalizeQuantities } from "./spoken-quantity.js";
import {
  STARTER_CATALOG,
  STARTER_CUSTOMERS,
  getCatalogForPreset,
  type SeedCustomer,
  type SeedSku
} from "./catalog-seed.js";
import type { StorePreset, TransactionDraft, VoiceQuerySpec } from "./contracts.js";
import { transliterateIndicToLatin } from "./indic.js";
import { formatPaiseAsRupees, rupeesToPaise, splitMrpInclusiveTax } from "./money.js";

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  quarter: 0.25,
  paun: 0.75,
  pauna: 0.75,
  paunabhar: 0.75,
  pavabhar: 0.25,
  paavbhar: 0.25,
  ek: 1,
  ik: 1,
  ondu: 1,
  onnu: 1,
  okati: 1,
  do: 2,
  be: 2,
  don: 2,
  rendu: 2,
  eradu: 2,
  randu: 2,
  dui: 2,
  teen: 3,
  tin: 3,
  tran: 3,
  moonu: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhah: 6,
  chha: 6,
  chhe: 6,
  saha: 6,
  aru: 6,
  aaru: 6,
  saat: 7,
  sat: 7,
  elu: 7,
  ezhu: 7,
  yedu: 7,
  aath: 8,
  ath: 8,
  ettu: 8,
  entu: 8,
  enimidi: 8,
  nau: 9,
  nav: 9,
  ombattu: 9,
  onbathu: 9,
  tommidi: 9,
  das: 10,
  dus: 10,
  daha: 10,
  hattu: 10,
  paththu: 10,
  pathu: 10,
  padi: 10,
  gyarah: 11,
  barah: 12,
  baarah: 12,
  bara: 12,
  pandrah: 15,
  pandra: 15,
  bees: 20,
  bis: 20,
  vis: 20,
  iruvai: 20,
  pachis: 25,
  pachchis: 25,
  pachhis: 25,
  tis: 30, tees: 30,
  chalis: 40, chaalis: 40,
  sattar: 70, pachahattar: 75,
  assi: 80, nabbe: 90,
  pachas: 50,
  pachchas: 50,
  panas: 50,
  pannas: 50,
  sau: 100,
  shambhar: 100,
  nooru: 100,
  pao: 0.25,
  pav: 0.25,
  paav: 0.25,
  aadha: 0.5,
  adha: 0.5,
  ardha: 0.5,
  ara: 0.5,
  half: 0.5,
  dedh: 1.5,
  dodh: 1.5,
  sava: 1.25,
  savva: 1.25,
  dhai: 2.5,
  adhi: 0.5
};

const UNIT_PATTERN =
  "(?:kg|keji|kilo|g|gram|graam|ml|l|litre|liter|litar|pack|packet|paiket|pcs|piece|nag|bori|peti|carton)";
const CURRENCY_PATTERN =
  "(?:rupaye|rupae|rupay|rupai|rupe|rupee|rupees|rupaya|rupiya|rupaiya|rupayalu|rupayi|rubay|roobai|roopa|rupa|taka|rs)";

export interface SandboxParseResult {
  draft: TransactionDraft;
  normalizedTranscript: string;
  englishSummary: string;
  subtotalPaise: number;
  taxPaise: number;
  candidateCustomers: SeedCustomer[];
  candidateSkus: SeedSku[];
  warnings: string[];
}

export interface VoiceParseContext {
  catalog?: SeedSku[];
  customers?: SeedCustomer[];
}

function normalizeMultilingualNumbers(input: string): string {
  // Resolve script-specific words before lossy transliteration. In particular
  // आटा becomes "ata", a substring of the potato alias "batata".
  const latinized = transliterateIndicToLatin(input
    // Whisper can drop the aspiration in आधा. Restrict this alias to units.
    .replace(/(^|\s)आदा(?=\s+(?:किलो|लीटर|लिटर|kg|litre|liter)(?:\s|$|[,।]))/gi, "$1half")
    .replace(/आटा|आटे/g, "atta")
    .replace(/साठ/g, "60")
    .replace(/ऑनलाइन|ऑनलाईन/g, "online")
    .replace(/ऑयल/g, "oil")
    .replace(/(\d),(?=\d{3}\b)/g, "$1"))
    .replace(/\b(?:u[. ]*p[. ]*i|yu[. ]*pi[. ]*ai)\b/g, "upi")
    .replace(/\b(?:kaish|kesh)\b/g, "cash")
    .replace(/\b(?:gugal ?pe|google ?pay)\b/g, "gpay")
    .replace(/\b(?:phon ?pe|fon ?pe|phone ?pe)\b/g, "phonepe")
    .replace(/\bpetiem\b/g, "paytm")
    .replace(/\bkitana\b/g, "kitna")
    .replace(/\bkitane\b/g, "kitne")
    .replace(/\bkitani\b/g, "kitni")
    .replace(/\bgalle\b/g, "galla")
    .replace(/\bchaval\b/g, "chawal")
    .replace(/\bkil(?:on|om)\b/g, "kilo")
    .replace(/\bbasamati\b/g, "basmati")
    .replace(/\bshugar\b/g, "sugar")
    .replace(/\brais\b/g, "rice")
    .replace(/\bhajar\b/g, "hazar")
    .replace(/\b(kar|de|likh|jod|hata) do(?=$|[,.!?])/g, "$1")
    .replace(/\b(half|quarter) a\b/g, "$1")
    .replace(/\b(kilo|kg|litre|liter|pack|packet) of\b/g, "$1")
    .replace(/(\d)(?=[a-z])/g, "$1 ")
    .replace(/\b(kgs|kilograms?|kilos)\b/g, "kg")
    .replace(/\b(grams|gms?)\b/g, "gram")
    .replace(/\b(ltrs?|litres|liters)\b/g, "litre")
    .replace(/\b(millilitres?|milliliters?)\b/g, "ml")
    .replace(/\b(packets|packs|pkts?)\b/g, "pack")
    .replace(/\b(pieces|pc)\b/g, "pcs");
  return normalizeQuantities(latinized, NUMBER_WORDS);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveCatalog(preset: StorePreset, context?: VoiceParseContext): SeedSku[] {
  return context?.catalog !== undefined ? context.catalog : getCatalogForPreset(preset);
}

function resolveCustomers(context?: VoiceParseContext): SeedCustomer[] {
  return context?.customers !== undefined ? context.customers : STARTER_CUSTOMERS;
}

function matchCustomersWithBoundaries(normalized: string, customers: SeedCustomer[]): SeedCustomer[] {
  const matches: SeedCustomer[] = [];
  for (const cust of customers) {
    const terms = [...cust.aliases, cust.displayName.toLowerCase()]
      .map((a) => transliterateIndicToLatin(a))
      .filter(Boolean);
    if (
      terms.some((alias) => new RegExp(`\\b${escapeRegExp(alias)}\\b`, "i").test(normalized))
    ) {
      matches.push(cust);
    }
  }
  return Array.from(new Map(matches.map((c) => [c.customerId, c])).values());
}

export function fuzzyMatchSkus(
  query: string,
  preset?: StorePreset,
  limit = 5,
  customCatalog?: SeedSku[]
): SeedSku[] {
  const catalog = customCatalog ?? (preset ? getCatalogForPreset(preset) : STARTER_CATALOG);
  const normalizedQuery = transliterateIndicToLatin(query);
  if (!normalizedQuery) {
    return [];
  }

  // Exact alias match first so multi-word items like "chana dal" never get beaten by short partial fuzzy matches
  const exactMatches = catalog.filter(
    (sku) =>
      sku.canonicalName.toLowerCase() === normalizedQuery ||
      sku.aliases.some((alias) => alias.toLowerCase() === normalizedQuery)
  );
  if (exactMatches.length > 0) {
    return exactMatches.slice(0, limit);
  }

  const fuse = new Fuse(catalog, {
    keys: ["aliases", "canonicalName"],
    threshold: 0.28,
    ignoreLocation: true,
    minMatchCharLength: 3,
    includeScore: true
  });
  return fuse.search(normalizedQuery, { limit }).map((r) => r.item);
}

export function fuzzyMatchCustomers(
  query: string,
  limit = 5,
  customCustomers?: SeedCustomer[]
): SeedCustomer[] {
  const pool = customCustomers ?? STARTER_CUSTOMERS;
  const fuse = new Fuse(pool, {
    keys: ["displayName", "aliases"],
    threshold: 0.42,
    includeScore: true
  });
  return fuse.search(transliterateIndicToLatin(query), { limit }).map((r) => r.item);
}

function detectVoiceQuery(
  rawTrimmed: string,
  normalized: string,
  catalog: SeedSku[],
  customers: SeedCustomer[]
): {
  querySpec: VoiceQuerySpec;
  matchedCustomers: SeedCustomer[];
  matchedSkus: SeedSku[];
  summary: string;
} | null {
  const isQuestionLike =
    rawTrimmed.endsWith("?") ||
    /\b(kitna|kitne|kitni|kahan|kaun|kaunsa|kaunsi|kaunse|ketlu|ketla|kiti|evvalavu|entha|ethra|koto|yeshtu|batao|bataye|dikhao|pooch|summary|status|expiry|expire|margin|profit|padta|dead\s*stock|ruka\s+hua)\b/i.test(
      normalized
    );
  if (!isQuestionLike) {
    return null;
  }

  // 1. Cost / margin whisper query (suppressTts: true downstream)
  if (/\b(padta|kharid\s+rate|cost\s+price|margin|profit|munafa|nuksan)\b/i.test(normalized)) {
    const cleanedWords = normalized
      .replace(/\b(kitne|kitna|ka|ki|ke|padta|hai|margin|profit|cost|price|kharid|rate|batao)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const skuMatches = cleanedWords ? fuzzyMatchSkus(cleanedWords, undefined, 2, catalog) : [];
    const targetSku = skuMatches[0];
    return {
      querySpec: {
        queryId: "COST_MARGIN_WHISPER",
        ...(targetSku ? { productId: targetSku.skuId, productQuery: targetSku.canonicalName } : {})
      },
      matchedCustomers: [],
      matchedSkus: skuMatches,
      summary: targetSku
        ? `Voice Query (Silent Visual): Cost & Margin for ${targetSku.canonicalName}`
        : "Voice Query (Silent Visual): Product Cost & Margin"
    };
  }

  // 2. Expiry & stale loose bin check
  if (/\b(expire|expiry|kharab|purana|stale|bin)\b/i.test(normalized)) {
    return {
      querySpec: { queryId: "EXPIRY_AT_RISK" },
      matchedCustomers: [],
      matchedSkus: [],
      summary: "Voice Query: Near-Expiry Batches & Stale Loose Bins"
    };
  }

  // 3. Dead-stock locked capital check
  if (/\b(phansa|dead\s*stock|nahi\s+bik\w*|bika\s+nahi|ruka\s+hua|locked)\b/i.test(normalized)) {
    return {
      querySpec: { queryId: "DEAD_STOCK_CAPITAL" },
      matchedCustomers: [],
      matchedSkus: [],
      summary: "Voice Query (Silent Visual): Dead-Stock Capital Summary"
    };
  }

  // 4. EOD drawer cash summary
  if (/\b(galla|drawer|aaj\s+(?:ka\s+)?cash|kitna\s+cash|cash\s+hona|aaj\s+ki\s+bikri|eod)\b/i.test(normalized)) {
    return {
      querySpec: { queryId: "EOD_CASH_SUMMARY" },
      matchedCustomers: [],
      matchedSkus: [],
      summary: "Voice Query (Silent Visual): Expected Cash in Galla & EOD Tally"
    };
  }

  // 5. Customer udhaar balance query
  if (/\b(baaki|baki|udhaar|udhar|lena\s+hai|khata\w*|khate\w*|hisab|balance)\b/i.test(normalized)) {
    const matchedCustomers = matchCustomersWithBoundaries(normalized, customers);
    const single = matchedCustomers.length === 1 ? matchedCustomers[0] : undefined;
    return {
      querySpec: {
        queryId: "CUSTOMER_BALANCE",
        ...(single ? { customerId: single.customerId, customerQuery: single.displayName } : {})
      },
      matchedCustomers,
      matchedSkus: [],
      summary: single
        ? `Voice Query: Udhaar Balance for ${single.displayName}`
        : "Voice Query: Customer Udhaar Balance"
    };
  }

  return null;
}

function findItemAliasInNormalizedText(
  normalized: string,
  items: TransactionDraft["items"],
  catalog: SeedSku[]
): number {
  const candidates = items
    .map((item, idx) => {
      const sku =
        catalog.find((s) => s.skuId === item.skuId) ??
        STARTER_CATALOG.find((s) => s.skuId === item.skuId);
      const terms = sku
        ? [...sku.aliases, sku.canonicalName.toLowerCase()]
        : [item.canonicalName.toLowerCase()];
      return { idx, terms };
    })
    .flatMap(({ idx, terms }) => terms.map((term) => ({ idx, term })))
    .sort((a, b) => b.term.length - a.term.length);

  for (const { idx, term } of candidates) {
    if (term && new RegExp(`\\b${escapeRegExp(term)}\\b`, "i").test(normalized)) {
      return idx;
    }
  }
  return items.length - 1;
}

function applyCorrectionToActiveResult(
  rawTranscript: string,
  normalized: string,
  preset: StorePreset,
  activeResult: SandboxParseResult,
  catalog: SeedSku[]
): SandboxParseResult {
  const nextItems = activeResult.draft.items.map((item) => ({ ...item }));

  if (nextItems.length === 0) {
    const emptyCorrectionDraft: TransactionDraft = {
      intent: "CORRECTION",
      underlyingIntent: activeResult.draft.underlyingIntent ?? "SALE",
      rawTranscript,
      ...(activeResult.draft.customerId ? { customerId: activeResult.draft.customerId } : {}),
      ...(activeResult.draft.customerName ? { customerName: activeResult.draft.customerName } : {}),
      items: [],
      paymentSplit: { cashPaise: 0, upiPaise: 0, udhaarPaise: 0 },
      needsConfirmation: true,
      ambiguousFields: ["items"]
    };
    return {
      ...activeResult,
      draft: emptyCorrectionDraft,
      normalizedTranscript: normalized,
      englishSummary: buildEnglishSummary(emptyCorrectionDraft, 0),
      subtotalPaise: 0,
      taxPaise: 0,
      warnings: ["No active cart items to update or remove."]
    };
  }

  const targetIdx = findItemAliasInNormalizedText(normalized, nextItems, catalog);
  const targetItem = nextItems[targetIdx];
  const nums = Array.from(normalized.matchAll(/\b(\d+(?:\.\d+)?)\b/g))
    .map((m) => Number(m[1]))
    .filter((n) => Number.isFinite(n) && n > 0);
  const hasRemoveKeyword = /\b(hatao|hatado|hata|cancel|nikal|nikalo|remove|delete|mat)\b/i.test(normalized);
  const hasClearAllKeyword = /\b(sab|pura|poora|all|bill)\b/i.test(normalized) && hasRemoveKeyword;

  const warnings: string[] = [];
  if (hasClearAllKeyword) {
    nextItems.splice(0, nextItems.length);
    warnings.push("Cleared all items from active Draft Card.");
  } else if (hasRemoveKeyword || nums.length === 0) {
    const removed = nextItems.splice(targetIdx, 1)[0];
    warnings.push(
      removed
        ? `Removed ${removed.canonicalName} from active Draft Card.`
        : "Removed item from active Draft Card."
    );
  } else if (targetItem) {
    const spokenQty = nums[nums.length - 1] ?? 1;
    const targetSku =
      catalog.find((s) => s.skuId === targetItem.skuId) ??
      STARTER_CATALOG.find((s) => s.skuId === targetItem.skuId) ??
      getCatalogForPreset(preset).find((s) => s.skuId === targetItem.skuId);
    const isGramsOnly =
      /\b(g|gram|graam)\b/i.test(normalized) && !/\b(kg|kilo|keji)\b/i.test(normalized);

    let nextQuantityBase: number;
    let effectiveBillingUnits: number;
    if (isGramsOnly && targetItem.unitLabel === "kg") {
      nextQuantityBase = Math.max(1, Math.round(spokenQty));
      effectiveBillingUnits = spokenQty / 1000;
    } else {
      const multiplier = targetSku
        ? targetSku.skuType === "loose"
          ? targetSku.baseMultiplier
          : 1
        : targetItem.unitLabel === "kg"
          ? 1000
          : 1;
      nextQuantityBase = Math.max(1, Math.round(spokenQty * multiplier));
      effectiveBillingUnits = spokenQty;
    }

    nextItems[targetIdx] = {
      ...targetItem,
      quantityBase: nextQuantityBase,
      lineTotalPaise: Math.max(0, Math.round(effectiveBillingUnits * targetItem.unitPricePaise))
    };
    warnings.push(`Updated ${targetItem.canonicalName} quantity in active Draft Card.`);
  }

  const nextSubtotalPaise = nextItems.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const nextTaxPaise = nextItems.reduce((sum, item) => {
    const sku =
      catalog.find((s) => s.skuId === item.skuId) ??
      STARTER_CATALOG.find((s) => s.skuId === item.skuId);
    const gst = item.gstPercent ?? sku?.gstPercent ?? 0;
    return sum + splitMrpInclusiveTax(item.lineTotalPaise, gst).taxPaise;
  }, 0);

  const origCash = activeResult.draft.paymentSplit.cashPaise;
  const origUpi = activeResult.draft.paymentSplit.upiPaise;
  const origUdhaar = activeResult.draft.paymentSplit.udhaarPaise;
  const origPaid = origCash + origUpi;

  let nextCash = 0;
  let nextUpi = 0;
  let nextUdhaar = 0;
  if (nextSubtotalPaise > 0) {
    if (origPaid === 0) {
      nextUdhaar = nextSubtotalPaise;
    } else if (origUdhaar === 0 && origPaid >= activeResult.subtotalPaise) {
      if (origUpi > 0 && origCash === 0) {
        nextUpi = nextSubtotalPaise;
      } else if (origCash > 0 && origUpi === 0) {
        nextCash = nextSubtotalPaise;
      } else {
        nextCash = Math.min(origCash, nextSubtotalPaise);
        nextUpi = Math.max(0, nextSubtotalPaise - nextCash);
      }
    } else {
      nextCash = Math.min(origCash, nextSubtotalPaise);
      nextUpi = Math.min(origUpi, Math.max(0, nextSubtotalPaise - nextCash));
      nextUdhaar = Math.max(0, nextSubtotalPaise - nextCash - nextUpi);
    }
  }

  const ambiguousFields = activeResult.draft.ambiguousFields.filter((f) => f !== "items");
  if (nextItems.length === 0) {
    ambiguousFields.push("items");
  }

  if (!activeResult.draft.customerId && activeResult.candidateCustomers.length > 1) {
    if (!ambiguousFields.includes("customerId")) {
      ambiguousFields.push("customerId");
    }
    warnings.push(
      `Multiple customers matched (${activeResult.candidateCustomers.map((c) => c.displayName).join(" vs ")})`
    );
  }

  const resolvedCustomer = activeResult.draft.customerId
    ? activeResult.candidateCustomers.find((c) => c.customerId === activeResult.draft.customerId)
    : activeResult.candidateCustomers.length === 1
      ? activeResult.candidateCustomers[0]
      : undefined;
  if (resolvedCustomer && resolvedCustomer.riskTier === "RED" && nextUdhaar > 0) {
    warnings.push(`Credit warning: ${resolvedCustomer.displayName} is RED tier (overdue balance).`);
  }

  const preservedUnderlying: "SALE" | "PAYMENT" | "PURCHASE" =
    activeResult.draft.underlyingIntent ??
    (activeResult.draft.intent === "PAYMENT"
      ? "PAYMENT"
      : activeResult.draft.intent === "PURCHASE"
        ? "PURCHASE"
        : "SALE");

  const patchedDraft: TransactionDraft = {
    intent: "CORRECTION",
    underlyingIntent: preservedUnderlying,
    rawTranscript,
    ...(activeResult.draft.customerId ? { customerId: activeResult.draft.customerId } : {}),
    ...(activeResult.draft.customerName ? { customerName: activeResult.draft.customerName } : {}),
    items: nextItems,
    paymentSplit: { cashPaise: nextCash, upiPaise: nextUpi, udhaarPaise: nextUdhaar },
    needsConfirmation: true,
    ambiguousFields
  };

  return {
    ...activeResult,
    draft: patchedDraft,
    normalizedTranscript: normalized,
    englishSummary: buildEnglishSummary(patchedDraft, nextSubtotalPaise),
    subtotalPaise: nextSubtotalPaise,
    taxPaise: nextTaxPaise,
    warnings
  };
}

export function buildEnglishSummary(draft: TransactionDraft, subtotalPaise: number): string {
  if (draft.intent === "QUERY" && draft.querySpec) {
    return `Voice Query: ${draft.querySpec.queryId}`;
  }
  if (draft.intent === "EXPENSE") {
    const label = draft.expenseCategory === "OWNER_DRAW" ? "Owner Drawer Withdrawal" : "Drawer Cash Expense";
    return `${label}: ₹${formatPaiseAsRupees(draft.paymentSplit.cashPaise)}`;
  }
  if (draft.intent === "PAYMENT") {
    const paid = draft.paymentSplit.cashPaise + draft.paymentSplit.upiPaise;
    const party = draft.customerName ? ` from ${draft.customerName}` : "";
    return `Udhaar Settlement${party}: ₹${formatPaiseAsRupees(paid)} received`;
  }
  if (draft.intent === "CORRECTION" && draft.items.length === 0) {
    return "Draft Edit: Update or remove items in active cart";
  }
  if (draft.items.length === 0) {
    return "No billable items recognized yet";
  }
  const itemsStr = draft.items
    .map((i) => `${i.canonicalName} (${i.quantityBase} ${i.unitLabel === "kg" ? "g" : i.unitLabel})`)
    .join(", ");
  const party = draft.customerName ? ` for ${draft.customerName}` : "";
  const prefix =
    draft.intent === "CORRECTION"
      ? "Corrected Bill"
      : draft.intent === "PURCHASE"
        ? "Purchase Restock"
        : "Bill";
  return `${prefix}${party}: ${itemsStr} | Total ₹${formatPaiseAsRupees(subtotalPaise)} (Paid ₹${formatPaiseAsRupees(draft.paymentSplit.cashPaise + draft.paymentSplit.upiPaise)}, Udhaar ₹${formatPaiseAsRupees(draft.paymentSplit.udhaarPaise)})`;
}

/**
 * Deterministic multilingual/code-mixed parser supporting Devanagari, Gujarati,
 * Gurmukhi, Tamil, Telugu, Malayalam, Bengali, Kannada, and Hinglish.
 */
export function parseSandboxUtterance(
  rawTranscript: string,
  preset: StorePreset = "kirana",
  activeResult?: SandboxParseResult,
  context?: VoiceParseContext
): SandboxParseResult {
  const trimmed = rawTranscript.trim();
  const normalized = normalizeMultilingualNumbers(trimmed);
  const warnings: string[] = [];
  const catalog = resolveCatalog(preset, context);
  const customers = resolveCustomers(context);

  if (!trimmed) {
    const emptyDraft: TransactionDraft = {
      intent: "QUERY",
      rawTranscript: "",
      items: [],
      paymentSplit: { cashPaise: 0, upiPaise: 0, udhaarPaise: 0 },
      needsConfirmation: true,
      ambiguousFields: ["empty_transcript"]
    };
    return {
      draft: emptyDraft,
      normalizedTranscript: "",
      englishSummary: "Awaiting voice input",
      subtotalPaise: 0,
      taxPaise: 0,
      candidateCustomers: [],
      candidateSkus: [],
      warnings: ["Clear speech not detected. Speak an item or petty-cash command."]
    };
  }

  // 0. Hands-free voice actions ("Haan confirm", "Iska hold karo, naya bill")
  if (
    activeResult &&
    /\b(hold\s+karo|isko\s+hold|iska\s+hold|naya\s+bill|new\s+cart|hold\s+cart)\b/i.test(normalized)
  ) {
    return {
      ...activeResult,
      draft: {
        ...activeResult.draft,
        rawTranscript: trimmed,
        voiceAction: "HOLD_NEW_CART"
      },
      normalizedTranscript: normalized,
      warnings: [...activeResult.warnings, "Voice command: Parking cart and opening a new tab."]
    };
  }
  if (
    activeResult &&
    (activeResult.draft.items.length > 0 || activeResult.subtotalPaise > 0) &&
    /\b(haan\s+confirm|confirm\s+karo|bill\s+pakka|pakka\s+karo|confirm\s+bill)\b/i.test(normalized)
  ) {
    return {
      ...activeResult,
      draft: {
        ...activeResult.draft,
        rawTranscript: trimmed,
        voiceAction: "CONFIRM_DRAFT"
      },
      normalizedTranscript: normalized,
      warnings: [...activeResult.warnings, "Voice confirmation received: opening bill / commit action."]
    };
  }

  // 1. Parameterized Voice Q&A ("Bol ke Poocho") — checked before CORRECTION so "nahi bik raha?" isn't misread as cart delete
  const detectedQuery = detectVoiceQuery(trimmed, normalized, catalog, customers);
  if (detectedQuery) {
    const singleCust =
      detectedQuery.matchedCustomers.length === 1 ? detectedQuery.matchedCustomers[0] : undefined;
    const queryDraft: TransactionDraft = {
      intent: "QUERY",
      querySpec: detectedQuery.querySpec,
      rawTranscript: trimmed,
      ...(singleCust ? { customerId: singleCust.customerId, customerName: singleCust.displayName } : {}),
      items: [],
      paymentSplit: { cashPaise: 0, upiPaise: 0, udhaarPaise: 0 },
      needsConfirmation: true,
      ambiguousFields: detectedQuery.matchedCustomers.length > 1 ? ["customerId"] : []
    };
    return {
      draft: queryDraft,
      normalizedTranscript: normalized,
      englishSummary: detectedQuery.summary,
      subtotalPaise: 0,
      taxPaise: 0,
      candidateCustomers: detectedQuery.matchedCustomers,
      candidateSkus: detectedQuery.matchedSkus,
      warnings:
        detectedQuery.matchedCustomers.length > 1
          ? [
              `Multiple customers matched (${detectedQuery.matchedCustomers.map((c) => c.displayName).join(" vs ")})`
            ]
          : []
    };
  }

  // 2. Detect correction intent
  if (/\b(nahi|nahin|nako|hatao|hatado|cancel|galat|mat|remove|delete|nikal|nikalo)\b/i.test(normalized)) {
    if (activeResult && activeResult.draft.items.length > 0) {
      return applyCorrectionToActiveResult(trimmed, normalized, preset, activeResult, catalog);
    }
    const draft: TransactionDraft = {
      intent: "CORRECTION",
      rawTranscript: trimmed,
      items: [],
      paymentSplit: { cashPaise: 0, upiPaise: 0, udhaarPaise: 0 },
      needsConfirmation: true,
      ambiguousFields: []
    };
    return {
      draft,
      normalizedTranscript: normalized,
      englishSummary: buildEnglishSummary(draft, 0),
      subtotalPaise: 0,
      taxPaise: 0,
      candidateCustomers: [],
      candidateSkus: [],
      warnings: ["Correction intent detected: patches active Draft Card in place."]
    };
  }

  // 3. Detect petty-cash expense / owner draw ("chhota kharcha" / "ghar ke liye nikala")
  const isOwnerDraw = /\b(ghar\s+ke\s+liye|personal|nikala|nikale|owner\s+draw)\b/i.test(normalized);
  const hasExplicitExpenseWord =
    isOwnerDraw || /\b(kharcha|kharch|bhada|transport|bijli|kiraya|mazdoori)\b/i.test(normalized);
  const hasChaiOrAutoExpense =
    /\b(chai|auto)\b/i.test(normalized) && !/\b(patti|pack|packet|kg|kilo|gram|litre|liter)\b/i.test(normalized);
  if (hasExplicitExpenseWord || hasChaiOrAutoExpense) {
    const amtMatch = normalized.match(/\b(\d+(?:\.\d+)?)\b/);
    const cashPaise = amtMatch ? rupeesToPaise(Number(amtMatch[1])) : 0;
    const expenseCategory = isOwnerDraw ? "OWNER_DRAW" : "CASH_EXPENSE";
    const draft: TransactionDraft = {
      intent: "EXPENSE",
      expenseCategory,
      rawTranscript: trimmed,
      items: [],
      paymentSplit: { cashPaise, upiPaise: 0, udhaarPaise: 0 },
      needsConfirmation: true,
      ambiguousFields: cashPaise === 0 ? ["expense_amount"] : []
    };
    return {
      draft,
      normalizedTranscript: normalized,
      englishSummary: buildEnglishSummary(draft, cashPaise),
      subtotalPaise: cashPaise,
      taxPaise: 0,
      candidateCustomers: [],
      candidateSkus: [],
      warnings: cashPaise === 0 ? ["Could not detect expense rupee amount."] : []
    };
  }

  // 4. Detect PURCHASE (bulk restock) vs customer SALE
  const isPurchaseIntent = /\b(bori|peti|carton|kharida|kharid|restock|mal\s+aaya|maal\s+aaya|stock\s+aaya)\b/i.test(
    normalized
  );

  // Word-boundary customer matching prevents "500 gram" matching alias "ram"
  const uniqueCustomers = isPurchaseIntent ? [] : matchCustomersWithBoundaries(normalized, customers);

  // 5. Parse item clauses + optional unit & inline spoken unit price
  const items: TransactionDraft["items"] = [];
  const candidateSkus: SeedSku[] = [];

  const clauses = normalized
    .replace(/\b(aur|ane|ani|te|and|plus|mattu|aurr|or)\b/gi, ",")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

  const paidOrUpiLookahead =
    "(?:cash|jama|diya|diye|de\\s+diya|mila|mile|nakad|nagaad|rokda|rokada|apya|aapya|didha|aavya|dile|dila|ditta|ditte|kuduthen|kodutha|icharu|koduthu|paid|upi|gpay|phonepe|paytm|online)";
  const itemWithOptionalPriceRegex = new RegExp(
    `(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})?\\s+([a-z]+(?:\\s+[a-z]+)?)(?:\\s+(\\d+(?:\\.\\d+)?)\\s*${CURRENCY_PATTERN}\\b(?!\\s+${paidOrUpiLookahead}\\b)(?:\\s+(${UNIT_PATTERN}))?)?`,
    "gi"
  );

  const trailingQuantity = new RegExp(
    "^([a-z]+(?: [a-z]+)?) (\\d+(?:\\.\\d+)?) (" + UNIT_PATTERN + ")[.!?]*$", "i"
  );
  const unresolved = new Set<string>();
  for (const original of clauses) {
    // Feed product-first speech through the same pricing and conversion path.
    let clause = original.replace(trailingQuantity, "$2 $3 $1")
      .replace(/\b(kg|kilo|gram|litre|liter|litar) to /g, "$1 ");
    // Spoken orders often end with the weight after a delivery instruction.
    // Only bind it to a single unambiguous product, never silently default to one.
    const delayed = clause.match(new RegExp("^([^0-9]+?) (\\d+(?:\\.\\d+)?) (" + UNIT_PATTERN + ")[.!?]*$"));
    if (delayed && delayed[1] && /\b(?:bh?ij\w+|bhej\w*|dena|chahie|chahiye|dijie|dijiye|please|send)\b/.test(delayed[1])) {
      const prefix = delayed[1];
      const matches = catalog.flatMap(sku => {
        const alias = sku.aliases.find(name => new RegExp("\\b" + escapeRegExp(name) + "\\b", "i").test(prefix));
        return alias ? [alias] : [];
      });
      if (matches.length !== 1) {
        unresolved.add(original);
        continue;
      }
      clause = delayed[2] + " " + delayed[3] + " " + matches[0];
    }
    let clauseMatched = false;
    let hasNonPositiveExplicitQty = false;
    for (const match of clause.matchAll(itemWithOptionalPriceRegex)) {
      const matchIndex = match.index ?? 0;
      const hasUnaryMinus = matchIndex > 0 && clause[matchIndex - 1] === "-";
      const rawQty = hasUnaryMinus ? -Number(match[1]) : Number(match[1]);
      const rawItemUnit = (match[2] ?? "").trim().toLowerCase();
      const rawPhrase = (match[3] ?? "").trim();
      const spokenPriceRupees = match[4] ? Number(match[4]) : null;

      if (!Number.isFinite(rawQty) || rawQty <= 0) {
        hasNonPositiveExplicitQty = true;
        continue;
      }

      if (
        /^(rupaye|rupay|rupai|rupe|rs|jama|cash|upi|baaki|baki|mahine|khate|khata|udhar|udhaar|aaya|kharida)/i.test(
          rawPhrase
        )
      ) {
        continue;
      }

      const cleanPhrase = rawPhrase
        .replace(/\s+(kar|dena|dijiye|dijie|dejiye|chahiye|chahie|please|cash|upi|udhar|udhaar|online|likho|jodo|jod|likh|de|bhi|baki|baaki)$/i, "")
        .replace(/\b(bhai|ji|na|ke|ka|ki|ko|no|ni|nu|la|k|mein|me|ma|madhye|ta|aaya|kharida)\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleanPhrase) {
        continue;
      }

      const matches = fuzzyMatchSkus(cleanPhrase, preset, 2, catalog);
      const best = matches[0];

      if (best) {
        const isVolume = /^(ml|l|litre|liter|litar)$/.test(rawItemUnit);
        const isWeight = /^(kg|keji|kilo|g|gram|graam)$/.test(rawItemUnit);
        const units = rawItemUnit === "ml" ? rawQty / 1000 : rawQty;
        if ((isVolume && best.unitLabel !== "litre") ||
            (isWeight && best.unitLabel !== "kg") ||
            (best.skuType === "packed" && !Number.isInteger(units))) {
          unresolved.add(original);
          continue;
        }
        for (const m of matches) {
          if (!candidateSkus.some((s) => s.skuId === m.skuId)) {
            candidateSkus.push(m);
          }
        }
        const unitPricePaise =
          spokenPriceRupees !== null && Number.isFinite(spokenPriceRupees) && spokenPriceRupees > 0
            ? rupeesToPaise(spokenPriceRupees)
            : best.sellPricePaise;
        const baseMult = best.skuType === "loose" ? best.baseMultiplier : 1;
        const isGramsUnit = /^(?:g|gram|graam)$/i.test(rawItemUnit);
        const isBulkBori = isPurchaseIntent && /^(?:bori)$/i.test(rawItemUnit);

        let quantityBase: number;
        let effectiveBillingUnits: number;
        if (isGramsUnit && best.skuType === "loose" && best.unitLabel === "kg") {
          quantityBase = Math.max(1, Math.round(rawQty));
          effectiveBillingUnits = rawQty / 1000;
        } else if (isBulkBori && best.skuType === "loose" && best.unitLabel === "kg") {
          effectiveBillingUnits = rawQty * 50; // Default 50kg standard Indian bori when intake overrides weren't set
          quantityBase = Math.max(1, Math.round(effectiveBillingUnits * baseMult));
        } else {
          effectiveBillingUnits = units;
          quantityBase = Math.max(1, Math.round(units * baseMult));
        }

        const lineTotalPaise = Math.max(0, Math.round(effectiveBillingUnits * unitPricePaise));
        items.push({
          skuId: best.skuId,
          canonicalName: best.canonicalName,
          quantityBase,
          unitLabel: best.unitLabel,
          unitPricePaise,
          lineTotalPaise,
          confidence: spokenPriceRupees ? 0.92 : 0.88,
          baseMultiplier: baseMult,
          gstPercent: best.gstPercent
        });
        clauseMatched = true;
      } else if (spokenPriceRupees !== null && Number.isFinite(spokenPriceRupees) && spokenPriceRupees > 0) {
        const unitPricePaise = rupeesToPaise(spokenPriceRupees);
        const lineTotalPaise = Math.round(rawQty * unitPricePaise);
        items.push({
          skuId: `ADHOC_${cleanPhrase.toUpperCase().replace(/\s+/g, "_")}`,
          canonicalName: `${cleanPhrase} (Unlisted)`,
          quantityBase: Math.max(1, Math.round(rawQty * 1000)),
          unitLabel: "unit",
          unitPricePaise,
          lineTotalPaise,
          confidence: 0.55,
          baseMultiplier: 1000,
          gstPercent: 0
        });
        warnings.push(
          `Unlisted item "${cleanPhrase}" priced from speech at ₹${formatPaiseAsRupees(unitPricePaise)}.`
        );
        clauseMatched = true;
      } else if (rawItemUnit || (clauses.length > 1 && matchIndex === 0 &&
          !new RegExp("^" + paidOrUpiLookahead + "\\b", "i").test(rawPhrase))) {
        unresolved.add(original);
      }
    }

    // Per-clause fallback when a clause names an SKU without a leading quantity (e.g. "2 kilo chawal aur doodh")
    const isPurePaymentClause = new RegExp(
      `^\\d+(?:\\.\\d+)?\\s*(?:${CURRENCY_PATTERN}|${paidOrUpiLookahead})\\b`,
      "i"
    ).test(clause);
    if (!clauseMatched && !isPurePaymentClause && new RegExp("\\d\\s*(?:" + UNIT_PATTERN + ")\\b").test(clause)) {
      unresolved.add(original);
    }
    if (!clauseMatched && !hasNonPositiveExplicitQty && !isPurePaymentClause && !unresolved.has(original)) {
      const sortedAliases = catalog
        .flatMap((sku) => sku.aliases.map((alias) => ({ sku, alias })))
        .sort((a, b) => b.alias.length - a.alias.length);
      for (const { sku, alias } of sortedAliases) {
        if (
          !items.some((existing) => existing.skuId === sku.skuId) &&
          new RegExp(`\\b${escapeRegExp(alias)}\\b`, "i").test(clause)
        ) {
          const baseMult = sku.skuType === "loose" ? sku.baseMultiplier : 1;
          items.push({
            skuId: sku.skuId,
            canonicalName: sku.canonicalName,
            quantityBase: baseMult,
            unitLabel: sku.unitLabel,
            unitPricePaise: sku.sellPricePaise,
            lineTotalPaise: sku.sellPricePaise,
            confidence: 0.72,
            baseMultiplier: baseMult,
            gstPercent: sku.gstPercent
          });
          if (!candidateSkus.some((s) => s.skuId === sku.skuId)) {
            candidateSkus.push(sku);
          }
          break;
        }
      }
    }
  }

  const subtotalPaise = items.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const taxPaise = items.reduce((sum, item) => {
    const sku = catalog.find((s) => s.skuId === item.skuId);
    const gst = item.gstPercent ?? sku?.gstPercent ?? 0;
    return sum + splitMrpInclusiveTax(item.lineTotalPaise, gst).taxPaise;
  }, 0);

  // 6. Parse payment split (Cash / UPI / Udhaar or Khata) across regional terms
  const paidVerbs =
    "(?:cash|jama|diya|diye|de\\s+diya|mila|mile|nakad|nagaad|rokda|rokada|apya|aapya|didha|aavya|dile|dila|ditta|ditte|kuduthen|kodutha|icharu|koduthu|paid)";
  const upiVerbs = "(?:upi|gpay|phonepe|paytm|online)";
  const upiMatch = normalized.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${CURRENCY_PATTERN}\\s*)?${upiVerbs}\\b`, "i"));
  const cashMatch = normalized.match(
    new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${CURRENCY_PATTERN}\\s*)?${paidVerbs}\\b`, "i")
  );
  let upiPaise = upiMatch ? rupeesToPaise(Number(upiMatch[1])) : 0;
  let cashPaise = cashMatch ? rupeesToPaise(Number(cashMatch[1])) : 0;

  const toUpi = /\b(?:baki|baaki|rest|remaining)\s+(?:upi|gpay|phonepe|paytm|online)\b/.test(normalized);
  const toCash = /\b(?:baki|baaki|rest|remaining)\s+(?:cash|nakad)\b/.test(normalized);
  const hasUpi = /\b(?:upi|gpay|phonepe|paytm|online)\b/.test(normalized);
  const hasCreditKeyword = /\b(baaki|baki|udhaar|udhar|udhari|khata\w*|khate\w*|khatu\w*|credit)\b/i.test(normalized);
  if (subtotalPaise > 0) {
    if (!upiMatch && (toUpi || (hasUpi && !cashMatch && !hasCreditKeyword))) {
      upiPaise = Math.max(0, subtotalPaise - cashPaise);
    } else if (toCash && !cashMatch) {
      cashPaise = Math.max(0, subtotalPaise - upiPaise);
    }
  }
  const paidPaise = cashPaise + upiPaise;
  const matchedCustomer = uniqueCustomers.length === 1 ? uniqueCustomers[0] : undefined;

  // Handle pure udhaar settlement payment (e.g. "Ramesh ne 200 rupaye jama kiye" with 0 items)
  if (!isPurchaseIntent && items.length === 0 && paidPaise > 0 && !unresolved.size) {
    const missingSale = /\b(?:baaki|baki|remaining|rest)\s+(?:udhaar|udhar|credit|khate|khata)\b/.test(normalized);
    const paymentDraft: TransactionDraft = {
      intent: "PAYMENT",
      rawTranscript: trimmed,
      ...(matchedCustomer ? { customerId: matchedCustomer.customerId, customerName: matchedCustomer.displayName } : {}),
      items: [],
      paymentSplit: { cashPaise, upiPaise, udhaarPaise: 0 },
      needsConfirmation: true,
      ambiguousFields: [...(uniqueCustomers.length > 1 ? ["customerId"] : []), ...(missingSale ? ["items"] : [])]
    };
    return {
      draft: paymentDraft,
      normalizedTranscript: normalized,
      englishSummary: buildEnglishSummary(paymentDraft, paidPaise),
      subtotalPaise: paidPaise,
      taxPaise: 0,
      candidateCustomers: uniqueCustomers,
      candidateSkus,
      warnings: [
        ...(uniqueCustomers.length > 1
          ? [`Multiple customers matched (${uniqueCustomers.map((c) => c.displayName).join(" vs ")})`] : []),
        ...(missingSale ? ["Include the items and quantities before splitting cash and credit."] : [])
      ]
    };
  }

  let udhaarPaise = 0;
  if (paidPaise > 0) {
    udhaarPaise = Math.max(0, subtotalPaise - paidPaise);
  } else if (hasCreditKeyword) {
    udhaarPaise = subtotalPaise;
  } else if (subtotalPaise > 0) {
    cashPaise = subtotalPaise;
  }

  const ambiguousFields: string[] = [];
  if (items.length && /\b(?:kya (?:bhav|bhaw|ret|rate|dam)|kitne (?:rupaye|rupe|kilo)|what (?:price|rate)|how much)\b/i.test(normalized)) {
    unresolved.add(normalized);
  }
  if (unresolved.size) {
    ambiguousFields.push("unresolvedItem");
    for (const phrase of unresolved) warnings.push('Check item and unit: "' + phrase + '"');
  }
  if (uniqueCustomers.length > 1) {
    ambiguousFields.push("customerId");
    warnings.push(`Multiple customers matched (${uniqueCustomers.map((c) => c.displayName).join(" vs ")})`);
  }
  if (items.length === 0) {
    ambiguousFields.push("items");
    warnings.push("No catalog SKU matched; select an item or include spoken price.");
  }

  if (matchedCustomer && matchedCustomer.riskTier === "RED" && udhaarPaise > 0) {
    warnings.push(`Credit warning: ${matchedCustomer.displayName} is RED tier (overdue balance).`);
  }

  const draft: TransactionDraft = {
    intent: isPurchaseIntent ? "PURCHASE" : "SALE",
    rawTranscript: trimmed,
    ...(matchedCustomer ? { customerId: matchedCustomer.customerId, customerName: matchedCustomer.displayName } : {}),
    items,
    paymentSplit: { cashPaise, upiPaise, udhaarPaise },
    needsConfirmation: true,
    ambiguousFields
  };

  return {
    draft,
    normalizedTranscript: normalized,
    englishSummary: buildEnglishSummary(draft, subtotalPaise),
    subtotalPaise,
    taxPaise,
    candidateCustomers: uniqueCustomers,
    candidateSkus,
    warnings
  };
}
