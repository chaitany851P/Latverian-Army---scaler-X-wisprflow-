import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  STARTER_CUSTOMERS,
  transliterateIndicToLatin,
  type SeedCustomer,
  type SeedSku,
  type StorePreset,
  buildEnglishSummary,
  splitMrpInclusiveTax,
  TransactionDraftSchema,
  type SandboxParseResult,
  type TransactionDraft
} from "@voicekhata/shared";
import type { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { UnifiedAiService } from "../ai/ai-service.js";

const GeminiRawExtractionSchema = z.object({
  intent: z.enum(["SALE", "PURCHASE", "EXPENSE", "PAYMENT", "QUERY", "CORRECTION"]),
  customerId: z.string().nullable().optional(),
  expenseCategory: z.enum(["CASH_EXPENSE", "OWNER_DRAW"]).nullable().optional(),
  queryId: z
    .enum([
      "EOD_CASH_SUMMARY",
      "CUSTOMER_BALANCE",
      "EXPIRY_AT_RISK",
      "DEAD_STOCK_CAPITAL",
      "COST_MARGIN_WHISPER"
    ])
    .nullable()
    .optional(),
  items: z
    .array(
      z.object({
        skuId: z.string(),
        quantityInBillingUnit: z.number().positive(),
        overrideUnitPricePaise: z.number().int().nonnegative().nullable().optional()
      })
    )
    .default([]),
  cashPaidPaise: z.number().int().nonnegative().default(0),
  upiPaidPaise: z.number().int().nonnegative().default(0),
  hasCreditKeyword: z.boolean().default(false)
});

/**
 * Uses Gemini Flash structured output directly over code-mixed Indian text
 * (no English pivot) constrained strictly to retrieved shop SKU/customer candidates.
 */
export async function extractVoiceDraftWithGemini(params: {
  client?: GoogleGenAI | null;
  aiService?: UnifiedAiService;
  transcript: string;
  preset: StorePreset;
  catalog?: SeedSku[];
  customers?: SeedCustomer[];
  timeoutMs?: number;
}): Promise<SandboxParseResult | null> {
  const catalog = params.catalog ?? getCatalogForPreset(params.preset);
  const customers = params.customers ?? STARTER_CUSTOMERS;
  const trimmed = params.transcript.trim();
  if (!trimmed || catalog.length === 0) {
    return null;
  }

  const prompt = [
    "You parse code-mixed Indian shop speech (Hindi, Hinglish, Gujarati, Marathi, Punjabi, Tamil, Telugu, Malayalam, Bengali, Kannada) directly into structured JSON without translating first.",
    "Only use skuId values from CATALOG and customerId values from CUSTOMERS. If multiple customers could match or customer is unclear, leave customerId null.",
    "Return JSON only matching keys: intent (SALE|PURCHASE|EXPENSE|PAYMENT|QUERY|CORRECTION), customerId, expenseCategory (CASH_EXPENSE|OWNER_DRAW|null), queryId, items ([{skuId, quantityInBillingUnit, overrideUnitPricePaise}]), cashPaidPaise, upiPaidPaise, hasCreditKeyword.",
    `CATALOG: ${JSON.stringify(catalog.slice(0, 15).map((s) => ({ skuId: s.skuId, name: s.canonicalName, aliases: s.aliases.slice(0, 5), unit: s.unitLabel, sellPricePaise: s.sellPricePaise })))}`,
    `CUSTOMERS: ${JSON.stringify(customers.slice(0, 10).map((c) => ({ customerId: c.customerId, displayName: c.displayName, aliases: c.aliases })))}`,
    `UTTERANCE: ${trimmed}`
  ].join("\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 4500);
  try {
    let extracted: z.infer<typeof GeminiRawExtractionSchema> | null = null;
    if (params.aiService) {
      const aiRes = await params.aiService.generateStructuredJson(
        prompt,
        GeminiRawExtractionSchema,
        params.timeoutMs ?? 4500
      );
      extracted = aiRes?.data ?? null;
    } else if (params.client) {
      const response = await Promise.race([
        params.client.models.generateContent({
          model: "gemini-2.5-flash",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            temperature: 0
          }
        }),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener("abort", () => reject(new Error("Gemini timeout")));
        })
      ]);

      const rawText = response.text?.trim();
      if (rawText) {
        const parsedRaw = GeminiRawExtractionSchema.safeParse(JSON.parse(rawText));
        if (parsedRaw.success) {
          extracted = parsedRaw.data;
        }
      }
    }

    if (!extracted) {
      return null;
    }
    const matchedSkus: SeedSku[] = [];
    const items: TransactionDraft["items"] = [];
    for (const row of extracted.items) {
      const sku = catalog.find((s) => s.skuId === row.skuId);
      if (!sku) continue;
      if (!matchedSkus.some((s) => s.skuId === sku.skuId)) {
        matchedSkus.push(sku);
      }
      const unitPricePaise =
        row.overrideUnitPricePaise !== undefined && row.overrideUnitPricePaise !== null
          ? row.overrideUnitPricePaise
          : sku.sellPricePaise;
      const multiplier = sku.skuType === "loose" ? sku.baseMultiplier : 1;
      const quantityBase = Math.max(1, Math.round(row.quantityInBillingUnit * multiplier));
      const lineTotalPaise = Math.max(0, Math.round(row.quantityInBillingUnit * unitPricePaise));
      items.push({
        skuId: sku.skuId,
        canonicalName: sku.canonicalName,
        quantityBase,
        unitLabel: sku.unitLabel,
        unitPricePaise,
        lineTotalPaise,
        confidence: 0.9,
        baseMultiplier: multiplier,
        gstPercent: sku.gstPercent
      });
    }

    const subtotalPaise =
      extracted.intent === "EXPENSE" || extracted.intent === "PAYMENT"
        ? extracted.cashPaidPaise + extracted.upiPaidPaise
        : items.reduce((sum, item) => sum + item.lineTotalPaise, 0);

    const taxPaise = items.reduce((sum, item) => {
      const sku = catalog.find((s) => s.skuId === item.skuId);
      return sum + splitMrpInclusiveTax(item.lineTotalPaise, sku?.gstPercent ?? 0).taxPaise;
    }, 0);

    const customer = extracted.customerId
      ? customers.find((c) => c.customerId === extracted.customerId)
      : undefined;

    let cashPaise = extracted.cashPaidPaise;
    const upiPaise = extracted.upiPaidPaise;
    let udhaarPaise = 0;
    const paidPaise = cashPaise + upiPaise;

    if (extracted.intent === "SALE") {
      if (paidPaise > 0) {
        udhaarPaise = Math.max(0, subtotalPaise - paidPaise);
      } else if (extracted.hasCreditKeyword) {
        udhaarPaise = subtotalPaise;
      } else if (subtotalPaise > 0) {
        cashPaise = subtotalPaise;
      }
    }

    const ambiguousFields: string[] = [];
    const warnings: string[] = [];
    if (extracted.intent === "SALE" && items.length === 0) {
      ambiguousFields.push("items");
      warnings.push("No catalog SKU matched; select an item or retry.");
    }
    if (!customer && customers.length > 1 && extracted.hasCreditKeyword) {
      ambiguousFields.push("customerId");
      warnings.push("Customer match ambiguous; tap candidate chip.");
    }
    if (customer && customer.riskTier === "RED" && udhaarPaise > 0) {
      warnings.push(`Credit warning: ${customer.displayName} is RED tier (overdue balance).`);
    }

    const candidateDraft: TransactionDraft = {
      intent: extracted.intent,
      rawTranscript: trimmed,
      ...(extracted.expenseCategory ? { expenseCategory: extracted.expenseCategory } : {}),
      ...(extracted.queryId
        ? {
            querySpec: {
              queryId: extracted.queryId,
              ...(customer ? { customerId: customer.customerId } : {})
            }
          }
        : {}),
      ...(customer ? { customerId: customer.customerId, customerName: customer.displayName } : {}),
      items,
      paymentSplit: { cashPaise, upiPaise, udhaarPaise },
      needsConfirmation: true,
      ambiguousFields
    };

    const validatedDraft = TransactionDraftSchema.safeParse(candidateDraft);
    if (!validatedDraft.success) {
      return null;
    }

    return {
      draft: validatedDraft.data,
      normalizedTranscript: transliterateIndicToLatin(trimmed),
      englishSummary:
        buildEnglishSummary(validatedDraft.data, subtotalPaise) ||
        `Bill Total ₹${formatPaiseAsRupees(subtotalPaise)}`,
      subtotalPaise,
      taxPaise,
      candidateCustomers: customer ? [customer] : [],
      candidateSkus: matchedSkus,
      warnings
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
