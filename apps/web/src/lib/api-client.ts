import type {
  AnalyticsRange,
  AnalyticsResponse,
  AuthLoginRequest,
  AuthLoginResponse,
  AuthUserSummary,
  BootstrapCustomer,
  BootstrapProduct,
  BootstrapResponse,
  CategoryDto,
  CommitTransactionRequest,
  CommitTransactionResponse,
  CopilotDailyResponse,
  CopilotDecisionRequest,
  CopilotProductAnalysisResponse,
  CreateCategoryRequest,
  CreateCustomerRequest,
  CreateExpenseRequest,
  CreateProductRequest,
  CreatePurchaseRequest,
  EmailLoginRequest,
  EmailSignupRequest,
  EodReconcileRequest,
  EodReconcileResponse,
  ExpenseListResponse,
  GallaAdjustRequest,
  GallaHistoryResponse,
  GallaSettingsUpdateRequest,
  GoogleAuthRequest,
  InventoryOverviewResponse,
  KhataCustomerDetail,
  KhataListResponse,
  KhataSortOrder,
  LocaleCode,
  ProductHistoryResponse,
  PurchaseListResponse,
  QueryAskRequest,
  QueryAskResponse,
  ShopOnboardingRequest,
  ShopOnboardingResponse,
  ShopSummary,
  StockAdjustRequest,
  ToggleSeasonalRequest,
  TranslateResponse,
  UpdateProductMrpRequest,
  UpdateProductRequest,
  UpdatePurchaseRequest,
  UpdateShopSettingsRequest,
  VoidInvoiceRequest,
  VoidInvoiceResponse
} from "@voicekhata/shared";

export const API_BASE_URL =
  process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";

const SESSION_STORAGE_KEY = "voicekhata_session_v1";

export interface AuthSession {
  token: string;
  expiresAt: string;
  shop: ShopSummary;
  user?: AuthUserSummary;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code = "API_ERROR", details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isNonRetriableSyncStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 409 || status === 422 || status >= 500;
}

export function isOfflineNetworkError(err: unknown): boolean {
  return !(err instanceof ApiError);
}

export function getAuthSession(): AuthSession | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      typeof parsed.token !== "string" ||
      !parsed.token ||
      typeof parsed.expiresAt !== "string" ||
      !parsed.shop ||
      typeof parsed.shop.id !== "string"
    ) {
      return null;
    }
    const expiresMs = Date.parse(parsed.expiresAt);
    if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed as AuthSession;
  } catch {
    return null;
  }
}

export function setAuthSession(session: AuthSession): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota issues
  }
}

export function clearAuthSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  token?: string;
  skipAuth?: boolean;
  signal?: AbortSignal;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }

  if (!options.skipAuth) {
    const token = options.token ?? getAuthSession()?.token;
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  }

  const init: RequestInit = {
    method: options.method ?? "GET",
    headers
  };

  if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
  }

  if (options.signal !== undefined) {
    init.signal = options.signal;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, init);
  const rawText = await response.text();
  let parsedBody: unknown = undefined;
  if (rawText) {
    try {
      parsedBody = JSON.parse(rawText) as unknown;
    } catch {
      parsedBody = { message: rawText };
    }
  }

  if (!response.ok) {
    const errObj =
      parsedBody && typeof parsedBody === "object"
        ? (parsedBody as { error?: unknown; message?: unknown; code?: unknown })
        : {};
    const message =
      (typeof errObj.error === "string" && errObj.error) ||
      (typeof errObj.message === "string" && errObj.message) ||
      `Request failed with HTTP ${response.status}`;
    const code = typeof errObj.code === "string" ? errObj.code : `HTTP_${response.status}`;
    throw new ApiError(response.status, message, code, parsedBody);
  }

  return parsedBody as T;
}

export async function loginWithPin(body: AuthLoginRequest): Promise<AuthLoginResponse> {
  const res = await apiFetch<AuthLoginResponse>("/api/v1/auth/login", {
    method: "POST",
    body,
    skipAuth: true
  });
  setAuthSession({
    token: res.token,
    expiresAt: res.expiresAt,
    shop: res.shop
  });
  return res;
}

export async function logoutSession(): Promise<void> {
  const session = getAuthSession();
  try {
    if (session) {
      await apiFetch<unknown>("/api/v1/auth/logout", {
        method: "POST",
        token: session.token
      });
    }
  } catch {
    // Always clear local session even if server logout fails
  } finally {
    clearAuthSession();
  }
}

export async function listShops(): Promise<{ shops: ShopSummary[] }> {
  return apiFetch<{ shops: ShopSummary[] }>("/api/v1/shops");
}

export async function onboardShop(body: ShopOnboardingRequest): Promise<ShopOnboardingResponse> {
  const res = await apiFetch<ShopOnboardingResponse>("/api/v1/shops/onboarding", {
    method: "POST",
    body,
    idempotencyKey: body.idempotencyKey,
    skipAuth: true
  });
  setAuthSession({
    token: res.token,
    expiresAt: res.expiresAt,
    shop: res.shop
  });
  return res;
}

export async function fetchBootstrap(): Promise<BootstrapResponse> {
  return apiFetch<BootstrapResponse>("/api/v1/bootstrap");
}

export async function commitTransaction(
  body: CommitTransactionRequest
): Promise<CommitTransactionResponse> {
  return apiFetch<CommitTransactionResponse>("/api/v1/transactions/commit", {
    method: "POST",
    body,
    idempotencyKey: body.idempotencyKey
  });
}

export async function signupWithEmail(body: EmailSignupRequest): Promise<AuthLoginResponse> {
  const res = await apiFetch<AuthLoginResponse>("/api/v1/auth/signup", {
    method: "POST",
    body,
    skipAuth: true
  });
  setAuthSession({
    token: res.token,
    expiresAt: res.expiresAt,
    shop: res.shop,
    ...(res.user ? { user: res.user } : {})
  });
  return res;
}

export async function loginWithEmail(body: EmailLoginRequest): Promise<AuthLoginResponse> {
  const res = await apiFetch<AuthLoginResponse>("/api/v1/auth/login-email", {
    method: "POST",
    body,
    skipAuth: true
  });
  setAuthSession({
    token: res.token,
    expiresAt: res.expiresAt,
    shop: res.shop,
    ...(res.user ? { user: res.user } : {})
  });
  return res;
}

export async function loginWithGoogle(body: GoogleAuthRequest): Promise<AuthLoginResponse> {
  const res = await apiFetch<AuthLoginResponse>("/api/v1/auth/google", {
    method: "POST",
    body,
    skipAuth: true
  });
  setAuthSession({
    token: res.token,
    expiresAt: res.expiresAt,
    shop: res.shop,
    ...(res.user ? { user: res.user } : {})
  });
  return res;
}

export async function verifyEmailToken(token: string): Promise<{ verified: boolean; user: AuthUserSummary }> {
  return apiFetch<{ verified: boolean; user: AuthUserSummary }>("/api/v1/auth/verify-email", {
    method: "POST",
    body: { token },
    skipAuth: true
  });
}

export async function resendVerificationEmail(
  email: string
): Promise<{ ok: boolean; sent: boolean; verificationPreviewUrl?: string }> {
  return apiFetch<{ ok: boolean; sent: boolean; verificationPreviewUrl?: string }>(
    "/api/v1/auth/resend-verification",
    {
      method: "POST",
      body: { email },
      skipAuth: true
    }
  );
}

export async function fetchAuthMe(): Promise<{ shop: ShopSummary; user: AuthUserSummary | null }> {
  return apiFetch<{ shop: ShopSummary; user: AuthUserSummary | null }>("/api/v1/auth/me");
}

export async function fetchKhataList(sort: KhataSortOrder = "high_to_low"): Promise<KhataListResponse> {
  return apiFetch<KhataListResponse>(`/api/v1/khata?sort=${encodeURIComponent(sort)}`);
}

export async function fetchKhataCustomerDetail(
  customerId: string
): Promise<KhataCustomerDetail> {
  return apiFetch<KhataCustomerDetail>(`/api/v1/khata/${encodeURIComponent(customerId)}`);
}

export async function createKhataCustomer(
  body: CreateCustomerRequest,
  idempotencyKey?: string
): Promise<{ customer: BootstrapCustomer }> {
  return apiFetch<{ customer: BootstrapCustomer }>("/api/v1/khata/customers", {
    method: "POST",
    body,
    ...(idempotencyKey ? { idempotencyKey } : {})
  });
}

export async function voidInvoice(
  invoiceId: string,
  body: VoidInvoiceRequest
): Promise<VoidInvoiceResponse> {
  return apiFetch<VoidInvoiceResponse>(
    `/api/v1/invoices/${encodeURIComponent(invoiceId)}/void`,
    {
      method: "POST",
      body,
      idempotencyKey: body.idempotencyKey
    }
  );
}

export async function fetchExpenses(businessDate?: string): Promise<ExpenseListResponse> {
  const qs = businessDate ? `?businessDate=${encodeURIComponent(businessDate)}` : "";
  return apiFetch<ExpenseListResponse>(`/api/v1/expenses${qs}`);
}

export async function createExpense(
  body: CreateExpenseRequest
): Promise<{ idempotentReplay?: boolean; expenseId?: string; status?: string }> {
  return apiFetch<{ idempotentReplay?: boolean; expenseId?: string; status?: string }>(
    "/api/v1/expenses",
    {
      method: "POST",
      body,
      idempotencyKey: body.idempotencyKey
    }
  );
}

export async function reconcileEod(
  body: EodReconcileRequest
): Promise<EodReconcileResponse> {
  return apiFetch<EodReconcileResponse>("/api/v1/copilot/eod/reconcile", {
    method: "POST",
    body
  });
}

export async function fetchInventory(): Promise<InventoryOverviewResponse> {
  return apiFetch<InventoryOverviewResponse>("/api/v1/inventory");
}

export async function createPurchase(
  body: CreatePurchaseRequest
): Promise<{ idempotentReplay?: boolean; receiptId?: string }> {
  return apiFetch<{ idempotentReplay?: boolean; receiptId?: string }>(
    "/api/v1/inventory/purchase",
    {
      method: "POST",
      body,
      idempotencyKey: body.idempotencyKey
    }
  );
}

export interface RecentInvoiceItemDto {
  id: string;
  productNameSnapshot: string;
  unitLabelSnapshot: string;
  qtyBase: number;
  qtyReturnedBase: number;
  lineTotalPaise: number;
}

export interface RecentInvoiceDto {
  id: string;
  billNumber: string;
  status: "COMMITTED" | "PARTIALLY_RETURNED" | "VOIDED";
  customerId: string | null;
  customerName: string | null;
  totalPaise: number;
  cashPaidPaise: number;
  upiPaidPaise: number;
  udhaarPaise: number;
  changeReturnedPaise: number;
  voidRefundCashPaise: number;
  voidRefundUpiPaise: number;
  businessDate: string;
  dueDate: string | null;
  createdAt: string;
  items: RecentInvoiceItemDto[];
}

export interface RecentInvoicesResponse {
  invoices: RecentInvoiceDto[];
}

export async function fetchRecentInvoices(params?: {
  businessDate?: string;
  limit?: number;
}): Promise<RecentInvoicesResponse> {
  const sp = new URLSearchParams();
  if (params?.businessDate) sp.set("businessDate", params.businessDate);
  if (params?.limit !== undefined) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return apiFetch<RecentInvoicesResponse>(`/api/v1/invoices${qs ? `?${qs}` : ""}`);
}

export async function emptyLooseBin(
  productId: string,
  idempotencyKey?: string
): Promise<{ ok?: boolean; binLastEmptiedAt?: string }> {
  const key =
    idempotencyKey ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `bin-${Date.now()}`);
  return apiFetch<{ ok?: boolean; binLastEmptiedAt?: string }>(
    `/api/v1/inventory/loose-bins/${encodeURIComponent(productId)}/empty`,
    {
      method: "POST",
      body: {},
      idempotencyKey: key
    }
  );
}

export async function toggleProductSeasonal(
  productId: string,
  body: ToggleSeasonalRequest
): Promise<{ productId?: string; isSeasonal?: boolean; seasonalSnoozedUntil?: string | null }> {
  return apiFetch<{ productId?: string; isSeasonal?: boolean; seasonalSnoozedUntil?: string | null }>(
    `/api/v1/inventory/products/${encodeURIComponent(productId)}/seasonal`,
    {
      method: "PATCH",
      body
    }
  );
}

export async function updateProductMrp(
  productId: string,
  body: UpdateProductMrpRequest
): Promise<{ productId?: string; canonicalName?: string; sellPricePaise?: number }> {
  return apiFetch<{ productId?: string; canonicalName?: string; sellPricePaise?: number }>(
    `/api/v1/inventory/products/${encodeURIComponent(productId)}/mrp`,
    {
      method: "PATCH",
      body
    }
  );
}

export async function askVoiceQuery(
  body: QueryAskRequest,
  lang?: LocaleCode
): Promise<QueryAskResponse> {
  const qs = lang ? `?lang=${encodeURIComponent(lang)}` : "";
  return apiFetch<QueryAskResponse>(`/api/v1/query/ask${qs}`, {
    method: "POST",
    body
  });
}

export async function fetchCopilotDaily(lang?: LocaleCode): Promise<CopilotDailyResponse> {
  const qs = lang ? `?lang=${encodeURIComponent(lang)}` : "";
  return apiFetch<CopilotDailyResponse>(`/api/v1/copilot/daily${qs}`);
}

export async function decideCopilotAction(
  actionId: string,
  body: CopilotDecisionRequest
): Promise<{
  id?: string;
  status?: string;
  action?: CopilotDailyResponse["actions"][number];
  executionResult?: Record<string, unknown> | null;
}> {
  return apiFetch<{
    id?: string;
    status?: string;
    action?: CopilotDailyResponse["actions"][number];
    executionResult?: Record<string, unknown> | null;
  }>(`/api/v1/copilot/actions/${encodeURIComponent(actionId)}/approve`, {
    method: "POST",
    body
  });
}

export async function fetchCopilotProductAnalysis(
  productId: string,
  lang?: LocaleCode
): Promise<CopilotProductAnalysisResponse> {
  const qs = lang ? `?lang=${encodeURIComponent(lang)}` : "";
  return apiFetch<CopilotProductAnalysisResponse>(
    `/api/v1/copilot/product-analysis/${encodeURIComponent(productId)}${qs}`
  );
}

export async function updateCustomer(
  customerId: string,
  body: Partial<CreateCustomerRequest> & { isActive?: boolean }
): Promise<{ customer: BootstrapCustomer | null }> {
  return apiFetch<{ customer: BootstrapCustomer | null }>(
    `/api/v1/khata/customers/${encodeURIComponent(customerId)}`,
    { method: "PATCH", body }
  );
}

export async function deactivateCustomer(customerId: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(
    `/api/v1/khata/customers/${encodeURIComponent(customerId)}`,
    { method: "DELETE" }
  );
}

// Stock, Categories & Purchase CRUD
export async function fetchCategories(): Promise<{ categories: CategoryDto[] }> {
  return apiFetch<{ categories: CategoryDto[] }>("/api/v1/categories");
}

export async function createCategory(body: CreateCategoryRequest): Promise<{ category: CategoryDto }> {
  return apiFetch<{ category: CategoryDto }>("/api/v1/categories", { method: "POST", body });
}

export async function fetchProducts(params: {
  search?: string;
  categoryId?: string;
  includeInactive?: boolean;
} = {}): Promise<{ products: BootstrapProduct[] }> {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.categoryId) qs.set("categoryId", params.categoryId);
  if (params.includeInactive) qs.set("includeInactive", "true");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<{ products: BootstrapProduct[] }>(`/api/v1/products${suffix}`);
}

export async function createProduct(body: CreateProductRequest): Promise<{ product: BootstrapProduct }> {
  return apiFetch<{ product: BootstrapProduct }>("/api/v1/products", { method: "POST", body });
}

export async function updateProduct(
  productId: string,
  body: UpdateProductRequest
): Promise<{ product: BootstrapProduct }> {
  return apiFetch<{ product: BootstrapProduct }>(`/api/v1/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body
  });
}

export async function deleteProduct(productId: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/v1/products/${encodeURIComponent(productId)}`, {
    method: "DELETE"
  });
}

export async function adjustProductStock(
  productId: string,
  body: StockAdjustRequest
): Promise<{ availableQtyBase: number }> {
  return apiFetch<{ availableQtyBase: number }>(
    `/api/v1/products/${encodeURIComponent(productId)}/adjust`,
    { method: "POST", body }
  );
}

export async function fetchProductHistory(productId: string): Promise<ProductHistoryResponse> {
  return apiFetch<ProductHistoryResponse>(
    `/api/v1/products/${encodeURIComponent(productId)}/history`
  );
}

export async function fetchPurchases(): Promise<PurchaseListResponse> {
  return apiFetch<PurchaseListResponse>("/api/v1/purchases");
}

export async function updatePurchase(
  purchaseId: string,
  body: UpdatePurchaseRequest
): Promise<{ purchase: unknown }> {
  return apiFetch<{ purchase: unknown }>(`/api/v1/purchases/${encodeURIComponent(purchaseId)}`, {
    method: "PATCH",
    body
  });
}

export async function voidPurchase(purchaseId: string, reason: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/v1/purchases/${encodeURIComponent(purchaseId)}/void`, {
    method: "POST",
    body: { reason }
  });
}

// Galla History & Settings
export async function fetchGallaHistory(date?: string): Promise<GallaHistoryResponse> {
  const qs = date ? `?date=${encodeURIComponent(date)}` : "";
  return apiFetch<GallaHistoryResponse>(`/api/v1/galla/history${qs}`);
}

export async function adjustGalla(body: GallaAdjustRequest): Promise<{ register: GallaHistoryResponse["todayRegister"] }> {
  return apiFetch<{ register: GallaHistoryResponse["todayRegister"] }>("/api/v1/galla/adjust", {
    method: "POST",
    body
  });
}

export async function updateGallaSettings(
  body: GallaSettingsUpdateRequest
): Promise<{ settings: GallaSettingsUpdateRequest; todayRegister: GallaHistoryResponse["todayRegister"] }> {
  return apiFetch("/api/v1/galla/settings", { method: "PATCH", body });
}

// Analytics
export async function fetchAnalytics(params: {
  range?: AnalyticsRange;
  from?: string;
  to?: string;
} = {}): Promise<AnalyticsResponse> {
  const qs = new URLSearchParams();
  if (params.range) qs.set("range", params.range);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<AnalyticsResponse>(`/api/v1/analytics${suffix}`);
}

// Shop Settings & Dynamic AI Translation
export async function checkShopSlug(slug: string): Promise<{ slug: string; available: boolean }> {
  return apiFetch<{ slug: string; available: boolean }>(
    `/api/v1/shops/check-slug?slug=${encodeURIComponent(slug)}`,
    { skipAuth: true }
  );
}

export async function updateShopSettings(body: UpdateShopSettingsRequest): Promise<{ shop: ShopSummary }> {
  const res = await apiFetch<{ shop: ShopSummary }>("/api/v1/shops/settings", { method: "PATCH", body });
  const existing = getAuthSession();
  if (existing) {
    setAuthSession({ ...existing, shop: res.shop });
  }
  return res;
}

export async function translateTexts(
  texts: string[],
  targetLanguage: LocaleCode,
  contextDomain = "retail"
): Promise<TranslateResponse> {
  return apiFetch<TranslateResponse>("/api/v1/i18n/translate", {
    method: "POST",
    body: { texts, targetLanguage, contextDomain },
    skipAuth: true
  });
}
