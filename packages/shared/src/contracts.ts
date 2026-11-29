import { z } from "zod";

export const StorePresetSchema = z.enum([
  "kirana",
  "dairy",
  "produce",
  "stationery",
  "general",
  "mini_supermarket"
]);
export type StorePreset = z.infer<typeof StorePresetSchema>;

export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string(),
  timestamp: z.string()
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const PaymentSplitSchema = z.object({
  cashPaise: z.number().int().nonnegative(),
  upiPaise: z.number().int().nonnegative(),
  udhaarPaise: z.number().int().nonnegative()
});

export const QueryIdSchema = z.enum([
  "EOD_CASH_SUMMARY",
  "CUSTOMER_BALANCE",
  "EXPIRY_AT_RISK",
  "DEAD_STOCK_CAPITAL",
  "COST_MARGIN_WHISPER"
]);
export type QueryId = z.infer<typeof QueryIdSchema>;

export const VoiceQuerySpecSchema = z.object({
  queryId: QueryIdSchema,
  customerId: z.string().optional(),
  customerQuery: z.string().optional(),
  productId: z.string().optional(),
  productQuery: z.string().optional()
});
export type VoiceQuerySpec = z.infer<typeof VoiceQuerySpecSchema>;

export const VoiceActionSchema = z.enum(["CONFIRM_DRAFT", "HOLD_NEW_CART"]);
export type VoiceAction = z.infer<typeof VoiceActionSchema>;

export const DraftLineItemSchema = z.object({
  skuId: z.string().min(1),
  canonicalName: z.string().min(1),
  quantityBase: z.number().int().positive(),
  unitLabel: z.string().min(1),
  unitPricePaise: z.number().int().nonnegative(),
  lineTotalPaise: z.number().int().nonnegative(),
  confidence: z.number().min(0).max(1),
  baseMultiplier: z.number().int().positive().optional(),
  gstPercent: z.number().min(0).max(100).optional()
});
export type DraftLineItem = z.infer<typeof DraftLineItemSchema>;

export const TransactionDraftSchema = z.object({
  intent: z.enum(["SALE", "PURCHASE", "EXPENSE", "PAYMENT", "QUERY", "CORRECTION"]),
  underlyingIntent: z.enum(["SALE", "PAYMENT", "PURCHASE"]).optional(),
  expenseCategory: z.enum(["CASH_EXPENSE", "OWNER_DRAW"]).optional(),
  querySpec: VoiceQuerySpecSchema.optional(),
  voiceAction: VoiceActionSchema.optional(),
  rawTranscript: z.string(),
  customerId: z.string().optional(),
  customerName: z.string().optional(),
  items: z.array(DraftLineItemSchema),
  paymentSplit: PaymentSplitSchema,
  needsConfirmation: z.literal(true),
  ambiguousFields: z.array(z.string()).default([])
});
export type TransactionDraft = z.infer<typeof TransactionDraftSchema>;

export const SeedCustomerSchema = z.object({
  customerId: z.string(),
  displayName: z.string(),
  aliases: z.array(z.string()),
  previousBalancePaise: z.number(),
  riskTier: z.enum(["GREEN", "AMBER", "RED"])
});

export const SeedSkuSchema = z.object({
  skuId: z.string(),
  canonicalName: z.string(),
  aliases: z.array(z.string()),
  presets: z.array(StorePresetSchema),
  skuType: z.enum(["packed", "loose"]),
  unitLabel: z.string(),
  baseMultiplier: z.number(),
  sellPricePaise: z.number(),
  gstPercent: z.number(),
  isMrpInclusive: z.boolean()
});

export const SandboxParseResultSnapshotSchema = z.object({
  draft: TransactionDraftSchema,
  normalizedTranscript: z.string(),
  englishSummary: z.string(),
  subtotalPaise: z.number().int().nonnegative(),
  taxPaise: z.number().int().nonnegative(),
  candidateCustomers: z.array(SeedCustomerSchema),
  candidateSkus: z.array(SeedSkuSchema),
  warnings: z.array(z.string())
});

export const SandboxParseRequestSchema = z.object({
  transcript: z.string().min(1, "Transcript is required"),
  preset: StorePresetSchema.default("kirana"),
  activeResult: SandboxParseResultSnapshotSchema.nullish(),
  catalog: z.array(SeedSkuSchema).optional(),
  customers: z.array(SeedCustomerSchema).optional()
});
export type SandboxParseRequest = z.infer<typeof SandboxParseRequestSchema>;

export const VoiceParseRequestSchema = z
  .object({
    transcript: z.string().optional(),
    audioBase64: z.string().optional(),
    mimeType: z.string().default("audio/webm"),
    durationMs: z.number().nonnegative().optional(),
    languageCode: z.string().default("unknown"),
    shopId: z.string().uuid().optional(),
    preset: StorePresetSchema.default("kirana"),
    activeResult: SandboxParseResultSnapshotSchema.nullish(),
    catalog: z.array(SeedSkuSchema).optional(),
    customers: z.array(SeedCustomerSchema).optional()
  })
  .refine(
    (data) => Boolean(data.transcript?.trim()) || Boolean(data.audioBase64?.trim()),
    { message: "Either non-empty transcript or audioBase64 is required" }
  );
export type VoiceParseRequest = z.infer<typeof VoiceParseRequestSchema>;
