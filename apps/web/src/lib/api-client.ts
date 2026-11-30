import type {
  AuthLoginRequest,
  AuthLoginResponse,
  BootstrapCustomer,
  BootstrapResponse,
  CommitTransactionRequest,
  CommitTransactionResponse,
  CopilotDailyResponse,
  CopilotDecisionRequest,
  CreateCustomerRequest,
  CreateExpenseRequest,
  CreatePurchaseRequest,
  EodReconcileRequest,
  EodReconcileResponse,
  ExpenseListResponse,
  InventoryOverviewResponse,
  KhataCustomerDetail,
  KhataListResponse,
  QueryAskRequest,
  QueryAskResponse,
  ShopOnboardingRequest,
  ShopOnboardingResponse,
  ShopSummary,
  ToggleSeasonalRequest,
  UpdateProductMrpRequest,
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
  return status === 400 || status === 401 || status === 404 || status === 409 || status === 422;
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

export async function fetchKhataList(): Promise<KhataListResponse> {
  return apiFetch<KhataListResponse>("/api/v1/khata");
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

export async function askVoiceQuery(body: QueryAskRequest): Promise<QueryAskResponse> {
  return apiFetch<QueryAskResponse>("/api/v1/query/ask", {
    method: "POST",
    body
  });
}

export async function fetchCopilotDaily(): Promise<CopilotDailyResponse> {
  return apiFetch<CopilotDailyResponse>("/api/v1/copilot/daily");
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
