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
  timestamp: z.string(),
  db: z.enum(["connected", "unconfigured", "error"]).optional(),
  aiProvider: z.string().optional()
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

export const VoiceAvailabilitySchema = z.object({ hindiHinglish: z.boolean() });
export const VoiceTranscriptionOptionsSchema = z.object({
  mode: z.enum(["hindi-hinglish", "auto"]).default("auto"),
  languageCode: z.string().max(24).default("unknown")
});
export const VoiceTranscriptionSchema = z.object({
  transcript: z.string().trim().min(1),
  languageCode: z.string(),
  provider: z.enum(["local-faster-whisper", "sarvam"]),
  profile: z.enum(["hindi-hinglish", "multilingual"]).optional(),
  needsReview: z.boolean().default(false)
});
export type VoiceTranscription = z.infer<typeof VoiceTranscriptionSchema>;

// ---------------------------------------------------------------------------
// F1-F6 Full-Stack Shared Contracts (Frozen Seam for API + Web)
// ---------------------------------------------------------------------------

export const LocaleCodeSchema = z.enum(["hi", "gu", "mr", "pa", "ta", "te", "ml", "bn", "kn", "en"]);
export type LocaleCode = z.infer<typeof LocaleCodeSchema>;

export const GstModeSchema = z.enum(["unregistered", "composition", "regular"]);
export type GstMode = z.infer<typeof GstModeSchema>;

export const RiskTierSchema = z.enum(["GREEN", "AMBER", "RED"]);
export type RiskTier = z.infer<typeof RiskTierSchema>;

export const GallaResetModeSchema = z.enum(["ZERO", "CUSTOM", "CARRY_FORWARD"]);
export type GallaResetMode = z.infer<typeof GallaResetModeSchema>;

export const KhataSortOrderSchema = z.enum([
  "default",
  "high_to_low",
  "low_to_high",
  "oldest_due",
  "newest_due"
]);
export type KhataSortOrder = z.infer<typeof KhataSortOrderSchema>;

export const AnalyticsRangeSchema = z.enum([
  "today",
  "yesterday",
  "week",
  "month",
  "month_wise",
  "year_wise",
  "custom"
]);
export type AnalyticsRange = z.infer<typeof AnalyticsRangeSchema>;

export const UnitPresetDtoSchema = z.object({
  id: z.string().uuid().optional(),
  label: z.string().min(1).max(32),
  qtyBase: z.number().int().positive(),
  unitName: z.string().min(1).max(24),
  sortOrder: z.number().int().default(0)
});
export type UnitPresetDto = z.infer<typeof UnitPresetDtoSchema>;

export const CategoryDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable().optional()
});
export type CategoryDto = z.infer<typeof CategoryDtoSchema>;

export const AuthUserSummarySchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string(),
  emailVerified: z.boolean(),
  avatarUrl: z.string().nullable().optional(),
  role: z.string().default("OWNER")
});
export type AuthUserSummary = z.infer<typeof AuthUserSummarySchema>;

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
  isOnboarded: z.boolean(),
  slug: z.string().nullable().optional(),
  customDomain: z.string().nullable().optional(),
  timezone: z.string().default("Asia/Kolkata").optional(),
  coldStart: z.boolean().default(true).optional(),
  gallaResetMode: GallaResetModeSchema.default("ZERO").optional(),
  gallaCustomResetPaise: z.number().int().nonnegative().default(0).optional(),
  gallaMinThresholdPaise: z.number().int().nonnegative().default(0).optional(),
  ownerEmail: z.string().email().nullable().optional(),
  settings: z.record(z.string(), z.unknown()).optional()
});
export type ShopSummary = z.infer<typeof ShopSummarySchema>;

export const AuthLoginRequestSchema = z.object({
  ownerPhone: z.string().min(8).max(20),
  pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4-6 digits")
});
export type AuthLoginRequest = z.infer<typeof AuthLoginRequestSchema>;

export const EmailSignupRequestSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  shopName: z.string().min(2).max(120),
  slug: z.string().min(2).max(64).optional(),
  presetType: StorePresetSchema.default("kirana"),
  defaultLanguage: LocaleCodeSchema.default("en"),
  openingCashPaise: z.number().int().nonnegative().default(0),
  seedDemoData: z.boolean().default(false)
});
export type EmailSignupRequest = z.infer<typeof EmailSignupRequestSchema>;

export const EmailLoginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128)
});
export type EmailLoginRequest = z.infer<typeof EmailLoginRequestSchema>;

export const GoogleAuthRequestSchema = z.object({
  idToken: z.string().min(10),
  shopName: z.string().min(2).max(120).optional(),
  presetType: StorePresetSchema.default("kirana"),
  defaultLanguage: LocaleCodeSchema.default("en"),
  seedDemoData: z.boolean().default(false)
});
export type GoogleAuthRequest = z.infer<typeof GoogleAuthRequestSchema>;

export const VerifyEmailRequestSchema = z.object({
  token: z.string().min(16)
});
export type VerifyEmailRequest = z.infer<typeof VerifyEmailRequestSchema>;

export const ResendVerificationRequestSchema = z.object({
  email: z.string().trim().email()
});
export type ResendVerificationRequest = z.infer<typeof ResendVerificationRequestSchema>;

export const AuthLoginResponseSchema = z.object({
  token: z.string(),
  expiresAt: z.string(),
  shop: ShopSummarySchema,
  user: AuthUserSummarySchema.optional(),
  requiresEmailVerification: z.boolean().optional(),
  verificationEmailSent: z.boolean().optional(),
  verificationPreviewUrl: z.string().optional()
});
export type AuthLoginResponse = z.infer<typeof AuthLoginResponseSchema>;

export const ShopOnboardingRequestSchema = z.object({
  idempotencyKey: z.string().min(4),
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(64).optional(),
  presetType: StorePresetSchema.default("kirana"),
  defaultLanguage: LocaleCodeSchema.default("hi"),
  gstMode: GstModeSchema.default("unregistered"),
  upiVpa: z.string().max(120).optional(),
  gstin: z.string().max(20).optional(),
  ownerPhone: z.string().min(8).max(20).optional(),
  pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4-6 digits").optional(),
  openingCashPaise: z.number().int().nonnegative().default(0),
  timezone: z.string().min(3).max(64).default("Asia/Kolkata"),
  seedDemoData: z.boolean().default(false)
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
  availableQtyBase: z.number().int(),
  categoryId: z.string().uuid().nullable().optional(),
  categoryName: z.string().nullable().optional(),
  unitCategory: z.enum(["weight", "volume", "count"]).optional(),
  isActive: z.boolean().default(true).optional(),
  unitPresets: z.array(UnitPresetDtoSchema).optional()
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
  status: z.enum(["OPEN", "CLOSED"]),
  minThresholdPaise: z.number().int().nonnegative().optional(),
  isBelowThreshold: z.boolean().optional(),
  resetMode: GallaResetModeSchema.optional()
});
export type CashRegisterSummary = z.infer<typeof CashRegisterSummarySchema>;

export const BootstrapResponseSchema = z.object({
  shop: ShopSummarySchema,
  products: z.array(BootstrapProductSchema),
  customers: z.array(BootstrapCustomerSchema),
  register: CashRegisterSummarySchema,
  categories: z.array(CategoryDtoSchema).optional(),
  user: AuthUserSummarySchema.optional()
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

// ---------------------------------------------------------------------------
// Enterprise Upgrade Contracts (CRUD, Galla History, Copilot, Analytics, AI)
// ---------------------------------------------------------------------------

export const UpdateShopSettingsRequestSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  slug: z.string().min(2).max(64).optional(),
  customDomain: z.string().max(120).nullable().optional(),
  defaultLanguage: LocaleCodeSchema.optional(),
  timezone: z.string().min(3).max(64).optional(),
  gstMode: GstModeSchema.optional(),
  gstin: z.string().max(20).nullable().optional(),
  upiVpa: z.string().max(120).nullable().optional(),
  openingCashPaise: z.number().int().nonnegative().optional(),
  expiryAlertDays: z.number().int().min(1).max(365).optional(),
  gallaResetMode: GallaResetModeSchema.optional(),
  gallaCustomResetPaise: z.number().int().nonnegative().optional(),
  gallaMinThresholdPaise: z.number().int().nonnegative().optional(),
  settings: z.record(z.string(), z.unknown()).optional()
});
export type UpdateShopSettingsRequest = z.infer<typeof UpdateShopSettingsRequestSchema>;

export const CreateCategoryRequestSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(240).optional()
});
export type CreateCategoryRequest = z.infer<typeof CreateCategoryRequestSchema>;

export const CreateProductRequestSchema = z.object({
  canonicalName: z.string().min(1).max(120),
  skuCode: z.string().max(64).optional(),
  aliases: z.array(z.string()).default([]),
  categoryId: z.string().uuid().optional(),
  skuType: z.enum(["packed", "loose"]).default("packed"),
  baseUnit: z.enum(["g", "ml", "pcs"]).default("pcs"),
  sellUnitName: z.string().min(1).max(24).default("pcs"),
  sellUnitBaseQty: z.number().int().positive().default(1),
  purchaseUnitName: z.string().max(24).optional(),
  conversionFactorBase: z.number().int().positive().default(1),
  sellPricePaise: z.number().int().nonnegative(),
  costPricePaise: z.number().int().nonnegative().default(0),
  gstRateBps: z.number().int().min(0).max(2800).default(0),
  isMrpInclusive: z.boolean().default(true),
  isFrequent: z.boolean().default(false),
  isSeasonal: z.boolean().default(false),
  freshnessWindowDays: z.number().int().positive().optional(),
  minThresholdBase: z.number().int().nonnegative().default(0),
  openingQtyBase: z.number().int().nonnegative().default(0),
  unitPresets: z.array(UnitPresetDtoSchema).optional()
});
export type CreateProductRequest = z.infer<typeof CreateProductRequestSchema>;

export const UpdateProductRequestSchema = z.object({
  canonicalName: z.string().min(1).max(120).optional(),
  skuCode: z.string().max(64).nullable().optional(),
  aliases: z.array(z.string()).optional(),
  categoryId: z.string().uuid().nullable().optional(),
  skuType: z.enum(["packed", "loose"]).optional(),
  baseUnit: z.enum(["g", "ml", "pcs"]).optional(),
  sellUnitName: z.string().min(1).max(24).optional(),
  sellUnitBaseQty: z.number().int().positive().optional(),
  purchaseUnitName: z.string().max(24).nullable().optional(),
  conversionFactorBase: z.number().int().positive().optional(),
  sellPricePaise: z.number().int().positive().max(100_000_000).optional(),
  costPricePaise: z.number().int().nonnegative().max(100_000_000).optional(),
  gstRateBps: z.number().int().min(0).max(2800).optional(),
  isMrpInclusive: z.boolean().optional(),
  isFrequent: z.boolean().optional(),
  isSeasonal: z.boolean().optional(),
  freshnessWindowDays: z.number().int().positive().nullable().optional(),
  minThresholdBase: z.number().int().nonnegative().optional(),
  isActive: z.boolean().optional(),
  priceChangeReason: z.string().max(160).optional(),
  unitPresets: z.array(UnitPresetDtoSchema).optional()
});
export type UpdateProductRequest = z.infer<typeof UpdateProductRequestSchema>;

export const StockAdjustRequestSchema = z.object({
  qtyDeltaBase: z.number().int().refine((v) => v !== 0, "Adjustment quantity must be non-zero"),
  reason: z.string().min(2).max(240)
});
export type StockAdjustRequest = z.infer<typeof StockAdjustRequestSchema>;

export const PriceHistoryEntrySchema = z.object({
  id: z.string().uuid(),
  oldSellPricePaise: z.number().int().nullable().optional(),
  newSellPricePaise: z.number().int().nullable().optional(),
  oldCostPricePaise: z.number().int().nullable().optional(),
  newCostPricePaise: z.number().int().nullable().optional(),
  reason: z.string().nullable().optional(),
  source: z.string(),
  changedAt: z.string()
});
export type PriceHistoryEntry = z.infer<typeof PriceHistoryEntrySchema>;

export const ProductHistoryResponseSchema = z.object({
  product: BootstrapProductSchema,
  movements: z.array(
    z.object({
      id: z.string().uuid(),
      movementType: z.string(),
      qtyDeltaBase: z.number().int(),
      qtyAfterBase: z.number().int().nullable().optional(),
      unitCostPaise: z.number().int().nullable().optional(),
      note: z.string().nullable().optional(),
      createdAt: z.string()
    })
  ),
  priceHistory: z.array(PriceHistoryEntrySchema)
});
export type ProductHistoryResponse = z.infer<typeof ProductHistoryResponseSchema>;

export const PurchaseItemDtoSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  productNameSnapshot: z.string(),
  purchaseUnitName: z.string(),
  qtyPurchaseUnits: z.number(),
  qtyBaseAdded: z.number().int(),
  costPerUnitPaise: z.number().int(),
  mrpPerUnitPaise: z.number().int().nullable().optional(),
  lineTotalPaise: z.number().int(),
  batchNo: z.string().nullable().optional(),
  expiryDate: z.string().nullable().optional(),
  isVoided: z.boolean()
});
export type PurchaseItemDto = z.infer<typeof PurchaseItemDtoSchema>;

export const PurchaseReceiptDtoSchema = z.object({
  id: z.string().uuid(),
  supplierName: z.string(),
  supplierInvoiceNo: z.string().nullable().optional(),
  purchaseDate: z.string(),
  totalAmountPaise: z.number().int().nonnegative(),
  cashPaidPaise: z.number().int().nonnegative(),
  upiPaidPaise: z.number().int().nonnegative(),
  creditPaise: z.number().int().nonnegative(),
  status: z.string(),
  source: z.string(),
  notes: z.string().nullable().optional(),
  createdAt: z.string(),
  items: z.array(PurchaseItemDtoSchema)
});
export type PurchaseReceiptDto = z.infer<typeof PurchaseReceiptDtoSchema>;

export const PurchaseListResponseSchema = z.object({
  purchases: z.array(PurchaseReceiptDtoSchema)
});
export type PurchaseListResponse = z.infer<typeof PurchaseListResponseSchema>;

export const UpdatePurchaseRequestSchema = z.object({
  supplierName: z.string().max(120).optional(),
  supplierInvoiceNo: z.string().max(64).nullable().optional(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  cashPaidPaise: z.number().int().nonnegative().optional(),
  upiPaidPaise: z.number().int().nonnegative().optional(),
  creditPaise: z.number().int().nonnegative().optional(),
  notes: z.string().max(300).nullable().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qtyPurchaseUnits: z.number().positive(),
        costPerUnitPaise: z.number().int().nonnegative(),
        mrpPerUnitPaise: z.number().int().nonnegative().optional(),
        batchNo: z.string().max(64).optional(),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
      })
    )
    .optional()
});
export type UpdatePurchaseRequest = z.infer<typeof UpdatePurchaseRequestSchema>;

export const GallaSettingsUpdateRequestSchema = z.object({
  resetMode: GallaResetModeSchema,
  customResetPaise: z.number().int().nonnegative().default(0),
  minThresholdPaise: z.number().int().nonnegative().default(0)
});
export type GallaSettingsUpdateRequest = z.infer<typeof GallaSettingsUpdateRequestSchema>;

export const GallaAdjustRequestSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  amountPaise: z.number().int().refine((v) => v !== 0, "Adjustment amount must be non-zero"),
  reason: z.string().min(2).max(240)
});
export type GallaAdjustRequest = z.infer<typeof GallaAdjustRequestSchema>;

export const GallaHistoryResponseSchema = z.object({
  todayRegister: CashRegisterSummarySchema,
  selectedDate: z.string(),
  selectedRegister: CashRegisterSummarySchema.nullable(),
  registers: z.array(CashRegisterSummarySchema),
  events: z.array(
    z.object({
      id: z.string().uuid(),
      businessDate: z.string(),
      eventType: z.string(),
      amountDeltaPaise: z.number().int(),
      balanceAfterPaise: z.number().int(),
      note: z.string().nullable().optional(),
      createdAt: z.string()
    })
  ),
  settings: z.object({
    resetMode: GallaResetModeSchema,
    customResetPaise: z.number().int().nonnegative(),
    minThresholdPaise: z.number().int().nonnegative(),
    timezone: z.string()
  })
});
export type GallaHistoryResponse = z.infer<typeof GallaHistoryResponseSchema>;

export const CopilotProductAnalysisResponseSchema = z.object({
  product: BootstrapProductSchema,
  metrics: z.object({
    availableQtyBase: z.number().int(),
    availableFormatted: z.string(),
    lockedCapitalPaise: z.number().int().nonnegative(),
    sales30dUnits: z.number().nonnegative(),
    sales30dRevenuePaise: z.number().int().nonnegative(),
    daysSinceLastSale: z.number().int().nullable(),
    currentMarginPct: z.number(),
    suggestedSellPricePaise: z.number().int().positive(),
    classification: z.enum(["DEAD_STOCK", "SLOW_MOVING", "HEALTHY", "LOW_MARGIN", "OUT_OF_STOCK"])
  }),
  headline: z.string(),
  aiSummary: z.string(),
  recommendationReason: z.string(),
  aiProvider: z.string(),
  priceHistory: z.array(PriceHistoryEntrySchema)
});
export type CopilotProductAnalysisResponse = z.infer<typeof CopilotProductAnalysisResponseSchema>;

export const AnalyticsResponseSchema = z.object({
  range: AnalyticsRangeSchema,
  fromDate: z.string(),
  toDate: z.string(),
  kpis: z.object({
    totalSalesPaise: z.number().int().nonnegative(),
    cashSalesPaise: z.number().int().nonnegative(),
    upiSalesPaise: z.number().int().nonnegative(),
    udhaarSalesPaise: z.number().int().nonnegative(),
    totalPurchasesPaise: z.number().int().nonnegative(),
    totalExpensesPaise: z.number().int().nonnegative(),
    cogsPaise: z.number().int().nonnegative(),
    grossProfitPaise: z.number().int(),
    netProfitPaise: z.number().int(),
    transactionCount: z.number().int().nonnegative(),
    stockValuationCostPaise: z.number().int().nonnegative(),
    stockValuationMrpPaise: z.number().int().nonnegative(),
    gallaCollectionPaise: z.number().int()
  }),
  trendSeries: z.array(
    z.object({
      label: z.string(),
      dateKey: z.string(),
      salesPaise: z.number().int().nonnegative(),
      purchasesPaise: z.number().int().nonnegative(),
      expensesPaise: z.number().int().nonnegative(),
      grossProfitPaise: z.number().int(),
      netProfitPaise: z.number().int(),
      gallaPaise: z.number().int(),
      txCount: z.number().int().nonnegative()
    })
  ),
  bestSelling: z.array(
    z.object({
      productId: z.string().uuid(),
      canonicalName: z.string(),
      qtySoldFormatted: z.string(),
      revenuePaise: z.number().int().nonnegative(),
      profitPaise: z.number().int()
    })
  ),
  slowMoving: z.array(
    z.object({
      productId: z.string().uuid(),
      canonicalName: z.string(),
      qtySoldFormatted: z.string(),
      availableFormatted: z.string(),
      lockedCapitalPaise: z.number().int().nonnegative()
    })
  ),
  deadStock: z.array(
    z.object({
      productId: z.string().uuid(),
      canonicalName: z.string(),
      availableFormatted: z.string(),
      lockedCapitalPaise: z.number().int().nonnegative()
    })
  ),
  dailyGallaRecords: z.array(CashRegisterSummarySchema)
});
export type AnalyticsResponse = z.infer<typeof AnalyticsResponseSchema>;

export const TranslateRequestSchema = z.object({
  targetLanguage: LocaleCodeSchema,
  texts: z.array(z.string().min(1).max(2000)).min(1).max(50),
  contextDomain: z.string().max(48).default("retail")
});
export type TranslateRequest = z.infer<typeof TranslateRequestSchema>;

export const TranslateResponseSchema = z.object({
  targetLanguage: LocaleCodeSchema,
  translations: z.array(z.string()),
  provider: z.string(),
  cachedCount: z.number().int().nonnegative()
});
export type TranslateResponse = z.infer<typeof TranslateResponseSchema>;
