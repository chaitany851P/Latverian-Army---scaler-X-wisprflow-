"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  STARTER_CUSTOMERS,
  StorePresetSchema,
  type AuthLoginResponse,
  type BootstrapCustomer,
  type BootstrapProduct,
  type CashRegisterSummary,
  type SandboxParseResult,
  type SeedCustomer,
  type ShopOnboardingResponse,
  type StorePreset
} from "@voicekhata/shared";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  CloudOff,
  Languages,
  LogIn,
  LogOut,
  Mic,
  Package,
  RefreshCw,
  Sparkles,
  Store,
  Wallet,
  Wifi,
  WifiOff
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import {
  ApiError,
  commitTransaction,
  fetchBootstrap,
  getAuthSession,
  logoutSession,
  type AuthSession
} from "../../lib/api-client";
import type { GeneratedBill } from "../../lib/bill";
import { offlineCounterDb } from "../../lib/offline-db";
import {
  loadCachedCustomers,
  loadCachedProducts,
  saveBootstrapCache
} from "../../lib/store-cache-db";
import { getFeatureLabels } from "../../messages/feature-translations";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { AuthGate } from "../auth/auth-gate";
import { CommitActionBar } from "../counter-extensions/commit-action-bar";
import { CustomerRiskBanner } from "../counter-extensions/customer-risk-banner";
import { ExpenseConfirmCard } from "../counter-extensions/expense-confirm-card";
import { QueryResultCard } from "../counter-extensions/query-result-card";
import { QuickTapGrid } from "../counter-extensions/quick-tap-grid";
import { CopilotTab } from "../copilot/copilot-tab";
import { GallaTab } from "../galla/galla-tab";
import { InventoryTab } from "../inventory/inventory-tab";
import { KhataTab } from "../khata/khata-tab";
import { OnboardingWizard } from "../onboarding/onboarding-wizard";
import { CounterBench } from "../playground/counter-bench";
import type { CounterActiveCartBridge, CounterShopContext } from "../playground/counter-bench.types";
import { OfflineSyncDrawer } from "../sync/offline-sync-drawer";
import {
  buildCommitRequestFromDraft,
  getSyncCounts,
  runOfflineSync,
  type SyncCounts
} from "../sync/sync-engine";

export type WorkspaceTab = "counter" | "khata" | "inventory" | "galla" | "copilot";

const emptySubscribe = () => () => {};

const PRESET_LABELS: Record<StorePreset, string> = {
  kirana: "Kirana",
  dairy: "Dairy",
  produce: "Produce",
  stationery: "Stationery",
  general: "General Store",
  mini_supermarket: "Mini Supermarket"
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function mapProductsToSeedSkus(
  products: BootstrapProduct[],
  preset: StorePreset
): SandboxParseResult["candidateSkus"] {
  return products.map((p) => ({
    skuId: p.id,
    canonicalName: p.canonicalName,
    aliases: p.skuCode ? [...p.aliases, p.skuCode] : p.aliases,
    presets: [preset],
    skuType: p.skuType,
    unitLabel: p.sellUnitName,
    baseMultiplier: p.sellUnitBaseQty,
    sellPricePaise: p.sellPricePaise,
    gstPercent: Math.round(p.gstRateBps / 100),
    isMrpInclusive: p.isMrpInclusive
  }));
}

function mapCustomersToSeedCustomers(customers: BootstrapCustomer[]): SeedCustomer[] {
  return customers.map((c) => ({
    customerId: c.id,
    displayName: c.displayName,
    aliases: c.aliases,
    previousBalancePaise: c.balancePaise,
    riskTier: c.riskTier
  }));
}

export function ShopWorkspace() {
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("counter");
  const [locale, setLocale] = useState<AppLocale>("hi");
  const [sandboxPreset, setSandboxPreset] = useState<StorePreset>("kirana");
  const [isOnline, setIsOnline] = useState(true);

  const [cachedProducts, setCachedProducts] = useState<BootstrapProduct[]>([]);
  const [cachedCustomers, setCachedCustomers] = useState<BootstrapCustomer[]>([]);
  const [bootstrapRegister, setBootstrapRegister] = useState<CashRegisterSummary | null>(null);
  const [syncCounts, setSyncCounts] = useState<SyncCounts>({
    pendingCount: 0,
    needsAttentionCount: 0,
    syncedCount: 0
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncDrawerOpen, setSyncDrawerOpen] = useState(false);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authView, setAuthView] = useState<"login" | "onboarding">("login");
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);

  const labels = getFeatureLabels(locale);
  const activeShop = session?.shop ?? null;
  const activePreset: StorePreset = activeShop?.presetType ?? sandboxPreset;

  const refreshSyncCounts = useCallback(async (shopId?: string) => {
    const counts = await getSyncCounts(shopId);
    setSyncCounts(counts);
  }, []);

  const hydrateShopCaches = useCallback(
    async (shopId: string, onlineNow: boolean) => {
      const [localProducts, localCustomers] = await Promise.all([
        loadCachedProducts(shopId),
        loadCachedCustomers(shopId)
      ]);
      if (localProducts.length > 0) setCachedProducts(localProducts);
      if (localCustomers.length > 0) setCachedCustomers(localCustomers);

      if (onlineNow) {
        try {
          const bootstrap = await fetchBootstrap();
          await saveBootstrapCache(bootstrap);
          setCachedProducts(bootstrap.products);
          setCachedCustomers(bootstrap.customers);
          setBootstrapRegister(bootstrap.register);
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            await logoutSession();
            setSession(null);
            setCachedProducts([]);
            setCachedCustomers([]);
            setBootstrapRegister(null);
            setWorkspaceNotice("Session expired. Sign in again to resume live sync.");
            setAuthModalOpen(true);
            return;
          }
          // Keep cached data if API is temporarily unreachable
        }
      }
      await refreshSyncCounts(shopId);
    },
    [refreshSyncCounts]
  );

  const triggerBackgroundSync = useCallback(
    async (shopId: string) => {
      setIsSyncing(true);
      try {
        await runOfflineSync({
          shopId,
          onProgress: () => {
            void refreshSyncCounts(shopId);
          }
        });
        await hydrateShopCaches(shopId, true);
      } finally {
        setIsSyncing(false);
      }
    },
    [hydrateShopCaches, refreshSyncCounts]
  );

  useEffect(() => {
    if (!isHydrated) return;

    const onlineNow = typeof navigator !== "undefined" ? navigator.onLine : true;
    setIsOnline(onlineNow);

    const storedSession = getAuthSession();
    if (storedSession) {
      setSession(storedSession);
      setLocale(storedSession.shop.defaultLanguage);
      void hydrateShopCaches(storedSession.shop.id, onlineNow).then(() => {
        if (onlineNow) {
          return triggerBackgroundSync(storedSession.shop.id);
        }
        return undefined;
      });
    } else {
      void refreshSyncCounts(undefined);
    }
  }, [hydrateShopCaches, isHydrated, refreshSyncCounts, triggerBackgroundSync]);

  useEffect(() => {
    if (!isHydrated) return;
    const handleOnline = () => {
      setIsOnline(true);
      if (session) {
        void triggerBackgroundSync(session.shop.id);
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [isHydrated, session, triggerBackgroundSync]);

  const handleAuthSuccess = async (
    result: AuthLoginResponse | ShopOnboardingResponse
  ) => {
    const nextSession: AuthSession = {
      token: result.token,
      expiresAt: result.expiresAt,
      shop: result.shop
    };
    setSession(nextSession);
    setLocale(result.shop.defaultLanguage);
    setAuthModalOpen(false);
    setWorkspaceNotice(`Connected to ${result.shop.name}.`);
    setTimeout(() => setWorkspaceNotice(null), 4000);
    await hydrateShopCaches(result.shop.id, isOnline);
    if (isOnline) {
      await triggerBackgroundSync(result.shop.id);
    }
  };

  const handleSignOut = async () => {
    await logoutSession();
    setSession(null);
    setCachedProducts([]);
    setCachedCustomers([]);
    setBootstrapRegister(null);
    await refreshSyncCounts(undefined);
    setWorkspaceNotice("Switched to Local Sandbox mode.");
    setTimeout(() => setWorkspaceNotice(null), 3500);
  };

  const shopContext: CounterShopContext | undefined = useMemo(() => {
    if (!activeShop) return undefined;
    return {
      shopId: activeShop.id,
      shopName: activeShop.name,
      preset: activeShop.presetType,
      ...(activeShop.upiVpa !== undefined ? { upiVpa: activeShop.upiVpa } : {})
    };
  }, [activeShop]);

  const injectedCatalogContext = useMemo(() => {
    if (activeShop && cachedProducts.length > 0) {
      return {
        catalog: mapProductsToSeedSkus(cachedProducts, activeShop.presetType),
        customers: mapCustomersToSeedCustomers(cachedCustomers)
      };
    }
    if (!activeShop) {
      return {
        catalog: getCatalogForPreset(sandboxPreset),
        customers: STARTER_CUSTOMERS
      };
    }
    return undefined;
  }, [activeShop, cachedCustomers, cachedProducts, sandboxPreset]);

  const handleBillCommitFromDialog = useCallback(
    async (bill: GeneratedBill, bridge: CounterActiveCartBridge) => {
      const parsed = bridge.parsed;
      if (!parsed) return;

      const resolvedCust =
        bridge.selectedCustomer ??
        (parsed.candidateCustomers.length === 1 ? (parsed.candidateCustomers[0] ?? null) : null);

      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `bill-${Date.now()}`;

      if (activeShop && isOnline) {
        const resolvedUuid =
          resolvedCust?.customerId && UUID_REGEX.test(resolvedCust.customerId)
            ? resolvedCust.customerId
            : undefined;
        const req = buildCommitRequestFromDraft({
          idempotencyKey,
          draft: parsed.draft,
          dueDateIso: bridge.dueDateIso,
          source: "VOICE",
          clientCreatedAt: bill.issuedAtIso,
          ...(resolvedUuid ? { resolvedCustomerId: resolvedUuid } : {})
        });
        try {
          const res = await commitTransaction(req);
          await hydrateShopCaches(activeShop.id, true);
          bridge.markCommittedAndReset(
            `${res.billNumber ?? bill.billNumber} committed (₹${formatPaiseAsRupees(res.totalPaise)}).`
          );
          return;
        } catch (err) {
          if (err instanceof ApiError && (err.status === 400 || err.status === 409 || err.status === 422)) {
            setWorkspaceNotice(`Commit blocked: ${err.message}`);
            throw err;
          }
          // Fall back to offline queue if network/5xx fails
        }
      }

      const candidateUuid = resolvedCust?.customerId ?? parsed.draft.customerId;
      await offlineCounterDb.pendingDrafts.add({
        idempotencyKey,
        rawTranscript: bill.rawTranscript,
        createdAt: bill.issuedAtIso,
        synced: 0,
        syncStatus: "pending",
        attemptCount: 0,
        preset: bill.preset,
        customerName: bill.customerName,
        previousBalancePaise: bill.previousBalancePaise,
        subtotalPaise: bill.currentBillPaise,
        taxPaise: bill.taxPaise,
        dueDateIso: bill.dueDateIso,
        billNumber: bill.billNumber,
        englishSummary: bill.englishSummary,
        draft: parsed.draft,
        ...(activeShop ? { shopId: activeShop.id } : {}),
        ...(candidateUuid && UUID_REGEX.test(candidateUuid)
          ? { resolvedCustomerId: candidateUuid }
          : {})
      });
      await refreshSyncCounts(activeShop?.id);
      bridge.markCommittedAndReset(`Saved ${bill.billNumber} to Offline Queue.`);
    },
    [activeShop, hydrateShopCaches, isOnline, refreshSyncCounts]
  );

  const handleCommitSuccess = async () => {
    if (activeShop) {
      await hydrateShopCaches(activeShop.id, isOnline);
    }
  };

  const totalBadgeCount = syncCounts.pendingCount + syncCounts.needsAttentionCount;

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof Mic;
  }> = [
    { id: "counter", label: labels.tabs.counter, icon: Mic },
    { id: "khata", label: labels.tabs.khata, icon: BookOpen },
    { id: "inventory", label: labels.tabs.inventory, icon: Package },
    { id: "galla", label: labels.tabs.galla, icon: Wallet },
    { id: "copilot", label: labels.tabs.copilot, icon: Sparkles }
  ];

  return (
    <div className="min-h-screen bg-[#F7F6F2] pb-24 text-stone-900 md:pb-12">
      <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-700 shadow-xs">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 32 32"
                fill="none"
                className="h-6 w-6"
                aria-hidden="true"
              >
                <path
                  d="M6.5 10.5L11.5 21.5L16.5 10.5"
                  stroke="#FFFFFF"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M20 12V20M23.5 9V23M27 13.5V18.5"
                  stroke="#A7F3D0"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-extrabold tracking-tight text-stone-950 sm:text-2xl">
                  VoiceKhata
                </h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                    activeShop
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-stone-200 bg-stone-100 text-stone-600"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeShop ? "bg-emerald-600" : "bg-stone-400"
                    }`}
                  />
                  {activeShop ? "Live POS" : "Sandbox"}
                </span>
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-stone-500">
                <Store className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                {activeShop ? (
                  <span className="font-semibold text-stone-800">
                    {activeShop.name} · {PRESET_LABELS[activeShop.presetType]}
                  </span>
                ) : (
                  <span>Local Sandbox · {PRESET_LABELS[sandboxPreset]}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeShop && bootstrapRegister ? (
              <button
                type="button"
                onClick={() => setActiveTab("galla")}
                className="hidden cursor-pointer items-center gap-2 rounded-xl border border-stone-200 bg-[#F7F6F2] px-3 py-2 text-left transition-colors hover:border-stone-300 lg:inline-flex"
              >
                <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                  Galla
                </span>
                <span className="vk-mono-num text-sm font-bold text-stone-900">
                  ₹{formatPaiseAsRupees(bootstrapRegister.expectedCashPaise)}
                </span>
              </button>
            ) : null}

            <div className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 shadow-[0_1px_0_rgba(28,25,23,0.03)]">
              <Languages className="h-4 w-4 text-stone-500" aria-hidden="true" />
              <select
                aria-label="App and voice language"
                value={locale}
                onChange={(e) => setLocale(e.target.value as AppLocale)}
                className="cursor-pointer bg-transparent text-sm font-semibold text-stone-900 focus:outline-none"
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.label}
                  </option>
                ))}
              </select>
            </div>

            {!activeShop ? (
              <select
                aria-label="Store preset"
                value={sandboxPreset}
                onChange={(e) =>
                  setSandboxPreset(StorePresetSchema.parse(e.target.value))
                }
                className="min-h-[44px] cursor-pointer rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-900 shadow-[0_1px_0_rgba(28,25,23,0.03)] focus:border-emerald-700 focus:outline-none"
              >
                {StorePresetSchema.options.map((p) => (
                  <option key={p} value={p}>
                    {PRESET_LABELS[p]}
                  </option>
                ))}
              </select>
            ) : null}

            <Button
              type="button"
              variant="outline"
              onClick={() => setSyncDrawerOpen(true)}
              className="min-h-[44px] px-3.5 text-sm"
            >
              {isSyncing ? (
                <RefreshCw className="h-4 w-4 animate-spin text-emerald-700" aria-hidden="true" />
              ) : syncCounts.needsAttentionCount > 0 ? (
                <AlertTriangle className="h-4 w-4 text-red-600" aria-hidden="true" />
              ) : isOnline ? (
                <Wifi className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              ) : (
                <WifiOff className="h-4 w-4 text-amber-700" aria-hidden="true" />
              )}
              <span>{isOnline ? labels.sync.onlineLabel : labels.sync.offlineLabel}</span>
              {totalBadgeCount > 0 ? (
                <span
                  className={`vk-mono-num rounded-full px-2 py-0.5 text-xs font-bold ${
                    syncCounts.needsAttentionCount > 0
                      ? "bg-red-100 text-red-900"
                      : "bg-amber-100 text-amber-900"
                  }`}
                >
                  {totalBadgeCount}
                </span>
              ) : null}
            </Button>

            {activeShop ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleSignOut()}
                className="min-h-[44px] px-3.5 text-sm"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                {labels.auth.logout}
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => {
                  setAuthView("login");
                  setAuthModalOpen(true);
                }}
                className="min-h-[44px] px-4 text-sm"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                {labels.auth.loginOrSetup}
              </Button>
            )}
          </div>
        </div>

        {/* Desktop structural workspace tab bar */}
        <div className="hidden border-t border-stone-200/80 bg-[#FAF9F6] md:block">
          <nav
            aria-label="Workspace Sections"
            className="mx-auto flex max-w-7xl items-center gap-1 px-4 sm:px-6"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative inline-flex min-h-[46px] cursor-pointer items-center gap-2 border-b-2 px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${
                    active
                      ? "border-emerald-700 bg-white text-stone-950"
                      : "border-transparent text-stone-600 hover:bg-stone-100/80 hover:text-stone-900"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${active ? "text-emerald-700" : "text-stone-500"}`}
                    aria-hidden="true"
                  />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {workspaceNotice ? (
        <div className="mx-auto mt-3 max-w-7xl px-4 sm:px-6">
          <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{workspaceNotice}</span>
          </div>
        </div>
      ) : null}

      {!isOnline ? (
        <div className="mx-auto mt-3 max-w-7xl px-4 sm:px-6">
          <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
            <CloudOff className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              Offline mode active — bills &amp; khata entries save in IndexedDB and sync automatically when online.
            </span>
          </div>
        </div>
      ) : null}

      <div className="mx-auto max-w-7xl">
        {activeTab === "counter" ? (
          <CounterBench
            mode="embedded"
            locale={locale}
            onLocaleChange={setLocale}
            onOfflineQueueChanged={() => {
              void refreshSyncCounts(activeShop?.id);
            }}
            onCommitBill={handleBillCommitFromDialog}
            {...(shopContext ? { shopContext } : {})}
            {...(injectedCatalogContext ? { injectedCatalogContext } : {})}
            slots={{
              quickTapCatalog: (bridge) => (
                <QuickTapGrid
                  bridge={bridge}
                  locale={locale}
                  preset={activePreset}
                  {...(activeShop && cachedProducts.length > 0
                    ? { products: cachedProducts }
                    : {})}
                />
              ),
              customerRiskBanner: (customer, udhaarPaise) => (
                <CustomerRiskBanner
                  customer={customer}
                  udhaarPaise={udhaarPaise}
                  locale={locale}
                />
              ),
              queryResultCard: (bridge) => (
                <QueryResultCard
                  bridge={bridge}
                  locale={locale}
                  preset={activePreset}
                  isAuthenticated={Boolean(activeShop)}
                  isOnline={isOnline}
                  cachedProducts={cachedProducts}
                  cachedCustomers={cachedCustomers}
                  register={bootstrapRegister}
                />
              ),
              expenseConfirmCard: (bridge) => (
                <ExpenseConfirmCard
                  bridge={bridge}
                  locale={locale}
                  isAuthenticated={Boolean(activeShop)}
                  isOnline={isOnline}
                  onSaved={() =>
                    activeShop ? hydrateShopCaches(activeShop.id, isOnline) : undefined
                  }
                  onOfflineQueued={() => refreshSyncCounts(activeShop?.id)}
                  {...(activeShop ? { shopId: activeShop.id } : {})}
                />
              ),
              commitActionButton: (bridge) => (
                <CommitActionBar
                  bridge={bridge}
                  locale={locale}
                  preset={activePreset}
                  isAuthenticated={Boolean(activeShop)}
                  isOnline={isOnline}
                  onCommitted={handleCommitSuccess}
                  onNonSaleSaved={() =>
                    activeShop ? hydrateShopCaches(activeShop.id, isOnline) : undefined
                  }
                  onOfflineQueued={() => refreshSyncCounts(activeShop?.id)}
                  {...(activeShop ? { shopId: activeShop.id } : {})}
                />
              )
            }}
          />
        ) : null}

        {activeTab === "khata" ? (
          <main className="px-4 py-6 sm:px-6">
            <KhataTab
              locale={locale}
              isAuthenticated={Boolean(activeShop)}
              isOnline={isOnline}
              onDataChanged={async () => {
                if (activeShop) {
                  await hydrateShopCaches(activeShop.id, isOnline);
                } else {
                  await refreshSyncCounts(undefined);
                }
              }}
              {...(activeShop
                ? {
                    shopId: activeShop.id,
                    shopName: activeShop.name,
                    ...(activeShop.upiVpa !== undefined ? { upiVpa: activeShop.upiVpa } : {})
                  }
                : {})}
            />
          </main>
        ) : null}

        {activeTab === "inventory" ? (
          <main className="px-4 py-6 sm:px-6">
            <InventoryTab
              locale={locale}
              preset={activePreset}
              products={cachedProducts}
              isAuthenticated={Boolean(activeShop)}
              isOnline={isOnline}
              onDataChanged={async () => {
                if (activeShop) {
                  await hydrateShopCaches(activeShop.id, isOnline);
                } else {
                  await refreshSyncCounts(undefined);
                }
              }}
              {...(activeShop ? { shopId: activeShop.id } : {})}
            />
          </main>
        ) : null}

        {activeTab === "galla" ? (
          <main className="px-4 py-6 sm:px-6">
            <GallaTab
              locale={locale}
              initialRegister={bootstrapRegister}
              isAuthenticated={Boolean(activeShop)}
              isOnline={isOnline}
              onDataChanged={async () => {
                if (activeShop) {
                  await hydrateShopCaches(activeShop.id, isOnline);
                } else {
                  await refreshSyncCounts(undefined);
                }
              }}
              {...(activeShop ? { shopId: activeShop.id } : {})}
            />
          </main>
        ) : null}

        {activeTab === "copilot" ? (
          <main className="px-4 py-6 sm:px-6">
            <CopilotTab
              locale={locale}
              isAuthenticated={Boolean(activeShop)}
              isOnline={isOnline}
              onDataChanged={async () => {
                if (activeShop) {
                  await hydrateShopCaches(activeShop.id, isOnline);
                }
              }}
              {...(activeShop ? { shopId: activeShop.id } : {})}
            />
          </main>
        ) : null}
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-stone-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 gap-1 px-2 py-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[48px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? "bg-emerald-50 text-emerald-800"
                    : "text-stone-600 hover:bg-stone-100"
                }`}
              >
                <Icon
                  className={`h-5 w-5 ${active ? "text-emerald-700" : "text-stone-500"}`}
                  aria-hidden="true"
                />
                <span className="max-w-full truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Auth / Store Onboarding Modal */}
      <Dialog open={authModalOpen} onOpenChange={setAuthModalOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogTitle className="sr-only">
            {authView === "login" ? labels.auth.title : labels.onboarding.title}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Sign in to an existing shop, create a new store, or continue in Local Sandbox.
          </DialogDescription>
          {authView === "login" ? (
            <AuthGate
              locale={locale}
              onAuthenticated={handleAuthSuccess}
              onOpenOnboarding={() => setAuthView("onboarding")}
              onContinueSandbox={() => setAuthModalOpen(false)}
            />
          ) : (
            <OnboardingWizard
              locale={locale}
              onOnboarded={handleAuthSuccess}
              onBackToLogin={() => setAuthView("login")}
              onContinueSandbox={() => setAuthModalOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Offline Sync Drawer */}
      <OfflineSyncDrawer
        open={syncDrawerOpen}
        onOpenChange={setSyncDrawerOpen}
        locale={locale}
        isOnline={isOnline}
        isAuthenticated={Boolean(activeShop)}
        onSyncCompleted={() => {
          void refreshSyncCounts(activeShop?.id);
          if (activeShop && isOnline) {
            void hydrateShopCaches(activeShop.id, true);
          }
        }}
        {...(activeShop ? { shopId: activeShop.id } : {})}
      />
    </div>
  );
}
