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

// ---------------------------------------------------------------------------
// F1-F6 Full-Stack Shared Contracts (Frozen Seam for API + Web)
// ---------------------------------------------------------------------------

export const LocaleCodeSchema = z.enum(["hi", "gu", "mr", "pa", "ta", "te", "ml", "bn", "kn", "en"]);
export type LocaleCode = z.infer<typeof LocaleCodeSchema>;

export const GstModeSchema = z.enum(["unregistered", "composition", "regular"]);
export type GstMode = z.infer<typeof GstModeSchema>;

export const RiskTierSchema = z.enum(["GREEN", "AMBER", "RED"]);
export type RiskTier = z.infer<typeof RiskTierSchema>;

export const ShopSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  presetType: StorePresetSchema,
  defaultLanguage: LocaleCodeSchema,
  gstMode: GstModeSchema,
  upiVpa: z.string().nullable().optional(),
  ownerPhone: z.string().nullable().optional(),
  gstin: z.string().nullable().optional(),
  openingCashPaise: z.number().int().nonnegative(),
  expiryAlertDays: z.number().int().positive(),
  isOnboarded: z.boolean()
});
export type ShopSummary = z.infer<typeof ShopSummarySchema>;

export const AuthLoginRequestSchema = z.object({
  ownerPhone: z.string().min(8).max(20),
  pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4-6 digits")
});
export type AuthLoginRequest = z.infer<typeof AuthLoginRequestSchema>;

export const AuthLoginResponseSchema = z.object({
  token: z.string(),
  expiresAt: z.string(),
  shop: ShopSummarySchema
});
export type AuthLoginResponse = z.infer<typeof AuthLoginResponseSchema>;

export const ShopOnboardingRequestSchema = z.object({
  idempotencyKey: z.string().min(4),
  name: z.string().min(2).max(120),
  presetType: StorePresetSchema.default("kirana"),
  defaultLanguage: LocaleCodeSchema.default("hi"),
  gstMode: GstModeSchema.default("unregistered"),
  upiVpa: z.string().max(120).optional(),
  gstin: z.string().max(20).optional(),
  ownerPhone: z.string().min(8).max(20),
  pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4-6 digits"),
  openingCashPaise: z.number().int().nonnegative().default(100000),
  seedDemoData: z.boolean().default(true)
});
export type ShopOnboardingRequest = z.infer<typeof ShopOnboardingRequestSchema>;

export const ShopOnboardingResponseSchema = z.object({
  shop: ShopSummarySchema,
  token: z.string(),
  expiresAt: z.string(),
  seededProductsCount: z.number().int().nonnegative(),
  seededCustomersCount: z.number().int().nonnegative(),
  idempotentReplay: z.boolean()
});
export type ShopOnboardingResponse = z.infer<typeof ShopOnboardingResponseSchema>;

export const BootstrapProductSchema = z.object({
  id: z.string().uuid(),
  skuCode: z.string().nullable().optional(),
  canonicalName: z.string(),
  aliases: z.array(z.string()),
  skuType: z.enum(["packed", "loose"]),
  baseUnit: z.enum(["g", "ml", "pcs"]),
  sellUnitName: z.string(),
  sellUnitBaseQty: z.number().int().positive(),
  purchaseUnitName: z.string().nullable().optional(),
  conversionFactorBase: z.number().int().positive(),
  sellPricePaise: z.number().int().nonnegative(),
  costPricePaise: z.number().int().nonnegative(),
  gstRateBps: z.number().int().nonnegative(),
  isMrpInclusive: z.boolean(),
  isFrequent: z.boolean(),
  isSeasonal: z.boolean(),
  seasonalSnoozedUntil: z.string().nullable().optional(),
  freshnessWindowDays: z.number().int().positive().nullable().optional(),
  minThresholdBase: z.number().int().nonnegative(),
  availableQtyBase: z.number().int()
});
export type BootstrapProduct = z.infer<typeof BootstrapProductSchema>;

export const BootstrapCustomerSchema = z.object({
  id: z.string().uuid(),
  customerCode: z.string().nullable().optional(),
  displayName: z.string(),
  phone: z.string().nullable().optional(),
  aliases: z.array(z.string()),
  preferredLang: LocaleCodeSchema,
  creditLimitPaise: z.number().int().nonnegative(),
  billingCycleDay: z.number().int().min(1).max(28).nullable().optional(),
  balancePaise: z.number().int(),
  riskTier: RiskTierSchema,
  oldestDueDate: z.string().nullable().optional()
});
export type BootstrapCustomer = z.infer<typeof BootstrapCustomerSchema>;

export const CashRegisterSummarySchema = z.object({
  id: z.string().uuid(),
  businessDate: z.string(),
  openingFloatPaise: z.number().int().nonnegative(),
  expectedCashPaise: z.number().int(),
  actualCashPaise: z.number().int().nullable().optional(),
  variancePaise: z.number().int().nullable().optional(),
  upiTotalPaise: z.number().int().nonnegative(),
  status: z.enum(["OPEN", "CLOSED"])
});
export type CashRegisterSummary = z.infer<typeof CashRegisterSummarySchema>;

export const BootstrapResponseSchema = z.object({
  shop: ShopSummarySchema,
  products: z.array(BootstrapProductSchema),
  customers: z.array(BootstrapCustomerSchema),
  register: CashRegisterSummarySchema
});
export type BootstrapResponse = z.infer<typeof BootstrapResponseSchema>;

export const CommitTransactionRequestSchema = z.object({
  idempotencyKey: z.string().min(4),
  draft: TransactionDraftSchema,
  customerId: z.string().uuid().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  source: z.enum(["VOICE", "MANUAL", "OFFLINE_SYNC"]).default("VOICE"),
  clientCreatedAt: z.string().optional()
});
export type CommitTransactionRequest = z.infer<typeof CommitTransactionRequestSchema>;

export const CommitTransactionResponseSchema = z.object({
  idempotentReplay: z.boolean(),
  intent: z.enum(["SALE", "PAYMENT"]),
  invoiceId: z.string().uuid().optional(),
  billNumber: z.string().optional(),
  totalPaise: z.number().int().nonnegative(),
  changeReturnedPaise: z.number().int().nonnegative(),
  customerId: z.string().uuid().optional(),
  balanceAfterPaise: z.number().int().optional(),
  warnings: z.array(z.string())
});
export type CommitTransactionResponse = z.infer<typeof CommitTransactionResponseSchema>;

export const CreateCustomerRequestSchema = z.object({
  displayName: z.string().min(1).max(120),
  phone: z.string().max(20).optional(),
  aliases: z.array(z.string()).default([]),
  preferredLang: LocaleCodeSchema.default("hi"),
  creditLimitPaise: z.number().int().nonnegative().default(200000),
  billingCycleDay: z.number().int().min(1).max(28).optional(),
  openingBalancePaise: z.number().int().nonnegative().default(0)
});
export type CreateCustomerRequest = z.infer<typeof CreateCustomerRequestSchema>;

export const KhataEntryDtoSchema = z.object({
  id: z.string().uuid(),
  entryType: z.string(),
  direction: z.enum(["DEBIT", "CREDIT"]),
  paymentMode: z.string(),
  amountPaise: z.number().int().nonnegative(),
  dueDate: z.string().nullable().optional(),
  entryDate: z.string(),
  invoiceId: z.string().uuid().nullable().optional(),
  billNumber: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  createdAt: z.string()
});
export type KhataEntryDto = z.infer<typeof KhataEntryDtoSchema>;

export const KhataListResponseSchema = z.object({
  customers: z.array(BootstrapCustomerSchema)
});
export type KhataListResponse = z.infer<typeof KhataListResponseSchema>;

export const KhataCustomerDetailSchema = z.object({
  customer: BootstrapCustomerSchema,
  entries: z.array(KhataEntryDtoSchema),
  invoices: z.array(
    z.object({
      id: z.string().uuid(),
      billNumber: z.string(),
      status: z.enum(["COMMITTED", "PARTIALLY_RETURNED", "VOIDED"]),
      totalPaise: z.number().int().nonnegative(),
      cashPaidPaise: z.number().int().nonnegative(),
      upiPaidPaise: z.number().int().nonnegative(),
      udhaarPaise: z.number().int().nonnegative(),
      businessDate: z.string(),
      dueDate: z.string().nullable().optional(),
      items: z.array(
        z.object({
          id: z.string().uuid(),
          productNameSnapshot: z.string(),
          unitLabelSnapshot: z.string(),
          qtyBase: z.number().int().positive(),
          qtyReturnedBase: z.number().int().nonnegative(),
          lineTotalPaise: z.number().int().nonnegative()
        })
      )
    })
  )
});
export type KhataCustomerDetail = z.infer<typeof KhataCustomerDetailSchema>;

export const VoidInvoiceRequestSchema = z.object({
  idempotencyKey: z.string().min(4),
  reason: z.string().min(2).max(240),
  returnItems: z
    .array(
      z.object({
        invoiceItemId: z.string().uuid(),
        qtyReturnBase: z.number().int().positive()
      })
    )
    .optional()
});
export type VoidInvoiceRequest = z.infer<typeof VoidInvoiceRequestSchema>;

export const VoidInvoiceResponseSchema = z.object({
  idempotentReplay: z.boolean(),
  invoiceId: z.string().uuid(),
  status: z.enum(["VOIDED", "PARTIALLY_RETURNED"]),
  refundCashPaise: z.number().int().nonnegative(),
  refundUpiPaise: z.number().int().nonnegative(),
  creditReversedPaise: z.number().int().nonnegative()
});
export type VoidInvoiceResponse = z.infer<typeof VoidInvoiceResponseSchema>;

export const CreateExpenseRequestSchema = z.object({
  idempotencyKey: z.string().min(4),
  category: z.enum(["CASH_EXPENSE", "OWNER_DRAW"]),
  paymentMode: z.enum(["CASH", "UPI"]).default("CASH"),
  amountPaise: z.number().int().positive(),
  description: z.string().min(1).max(240),
  rawTranscript: z.string().optional(),
  source: z.enum(["VOICE", "MANUAL", "OFFLINE_SYNC"]).default("VOICE")
});
export type CreateExpenseRequest = z.infer<typeof CreateExpenseRequestSchema>;

export const ExpenseListResponseSchema = z.object({
  businessDate: z.string(),
  totalCashExpensesPaise: z.number().int().nonnegative(),
  totalOwnerDrawPaise: z.number().int().nonnegative(),
  expenses: z.array(
    z.object({
      id: z.string().uuid(),
      category: z.enum(["CASH_EXPENSE", "OWNER_DRAW"]),
      paymentMode: z.enum(["CASH", "UPI"]),
      amountPaise: z.number().int().positive(),
      description: z.string(),
      expenseDate: z.string(),
      status: z.enum(["COMMITTED", "VOIDED"]),
      createdAt: z.string()
    })
  )
});
export type ExpenseListResponse = z.infer<typeof ExpenseListResponseSchema>;

export const EodReconcileRequestSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  actualCashPaise: z.number().int().nonnegative(),
  notes: z.string().max(400).optional()
});
export type EodReconcileRequest = z.infer<typeof EodReconcileRequestSchema>;

export const EodReconcileResponseSchema = CashRegisterSummarySchema;
export type EodReconcileResponse = z.infer<typeof EodReconcileResponseSchema>;

export const InventoryOverviewResponseSchema = z.object({
  expiryAtRisk: z.array(
    z.object({
      batchId: z.string().uuid(),
      productId: z.string().uuid(),
      canonicalName: z.string(),
      batchNo: z.string().nullable().optional(),
      qtyRemainingBase: z.number().int().nonnegative(),
      unitLabel: z.string(),
      expiryDate: z.string(),
      daysLeft: z.number().int(),
      severity: z.enum(["EXPIRED", "CRITICAL_5D", "WATCH"])
    })
  ),
  looseBins: z.array(
    z.object({
      binId: z.string().uuid(),
      productId: z.string().uuid(),
      canonicalName: z.string(),
      qtyRemainingBase: z.number().int().nonnegative(),
      freshnessWindowDays: z.number().int().positive(),
      daysSinceEmptied: z.number().int().nonnegative(),
      isStale: z.boolean(),
      binLastEmptiedAt: z.string()
    })
  ),
  lowStockReorder: z.array(
    z.object({
      productId: z.string().uuid(),
      canonicalName: z.string(),
      availableQtyBase: z.number().int(),
      thresholdBase: z.number().int().nonnegative(),
      suggestedOrderBase: z.number().int().nonnegative(),
      mode: z.enum(["VELOCITY_14D", "MIN_THRESHOLD_COLD_START"]),
      unitLabel: z.string()
    })
  ),
  deadStock: z.array(
    z.object({
      productId: z.string().uuid(),
      canonicalName: z.string(),
      availableQtyBase: z.number().int().nonnegative(),
      sellUnitBaseQty: z.number().int().positive(),
      lockedCapitalPaise: z.number().int().nonnegative(),
      isSeasonal: z.boolean(),
      seasonalSnoozedUntil: z.string().nullable().optional()
    })
  ),
  totalDeadStockCapitalPaise: z.number().int().nonnegative()
});
export type InventoryOverviewResponse = z.infer<typeof InventoryOverviewResponseSchema>;

export const CreatePurchaseRequestSchema = z.object({
  idempotencyKey: z.string().min(4),
  supplierName: z.string().max(120).optional(),
  supplierInvoiceNo: z.string().max(64).optional(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  cashPaidPaise: z.number().int().nonnegative().default(0),
  upiPaidPaise: z.number().int().nonnegative().default(0),
  creditPaise: z.number().int().nonnegative().default(0),
  rawTranscript: z.string().optional(),
  source: z.enum(["VOICE", "MANUAL", "OCR", "OFFLINE_SYNC"]).default("VOICE"),
  items: z
    .array(
      z.object({
        productId: z.string().uuid().optional(),
        skuCode: z.string().optional(),
        productName: z.string().optional(),
        qtyPurchaseUnits: z.number().positive(),
        costPerUnitPaise: z.number().int().nonnegative(),
        mrpPerUnitPaise: z.number().int().nonnegative().optional(),
        batchNo: z.string().max(64).optional(),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        resetLooseBin: z.boolean().default(false)
      })
    )
    .min(1)
});
export type CreatePurchaseRequest = z.infer<typeof CreatePurchaseRequestSchema>;

export const ToggleSeasonalRequestSchema = z.object({
  isSeasonal: z.boolean(),
  snoozeDays: z.number().int().min(1).max(365).optional()
});
export type ToggleSeasonalRequest = z.infer<typeof ToggleSeasonalRequestSchema>;

export const UpdateProductMrpRequestSchema = z.object({
  sellPricePaise: z.number().int().positive().max(100_000_000)
});
export type UpdateProductMrpRequest = z.infer<typeof UpdateProductMrpRequestSchema>;

export const QueryAskRequestSchema = z.object({
  queryId: QueryIdSchema,
  customerId: z.string().uuid().optional(),
  customerQuery: z.string().optional(),
  productId: z.string().uuid().optional(),
  productQuery: z.string().optional()
});
export type QueryAskRequest = z.infer<typeof QueryAskRequestSchema>;

export const QueryAskResponseSchema = z.object({
  queryId: QueryIdSchema,
  title: z.string(),
  summaryText: z.string(),
  suppressTts: z.boolean(),
  totalPaise: z.number().int().optional(),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
});
export type QueryAskResponse = z.infer<typeof QueryAskResponseSchema>;

export const CopilotDailyResponseSchema = z.object({
  runDate: z.string(),
  actions: z.array(
    z.object({
      id: z.string().uuid(),
      actionType: z.enum(["PRICE_ADVISORY", "EXPIRY_CLEARANCE", "RESTOCK_PO", "OVERDUE_UDHAAR"]),
      status: z.enum(["PENDING", "APPROVED", "DISMISSED", "EXECUTED", "EXPIRED"]),
      dedupeKey: z.string(),
      productId: z.string().uuid().nullable().optional(),
      batchId: z.string().uuid().nullable().optional(),
      customerId: z.string().uuid().nullable().optional(),
      payload: z.record(z.string(), z.unknown()),
      executionResult: z.record(z.string(), z.unknown()).nullable().optional(),
      resolvedAt: z.string().nullable().optional(),
      createdAt: z.string()
    })
  )
});
export type CopilotDailyResponse = z.infer<typeof CopilotDailyResponseSchema>;

export const CopilotDecisionRequestSchema = z.object({
  decision: z.enum(["APPROVED", "DISMISSED"]),
  overridePricePaise: z.number().int().positive().optional()
});
export type CopilotDecisionRequest = z.infer<typeof CopilotDecisionRequestSchema>;
