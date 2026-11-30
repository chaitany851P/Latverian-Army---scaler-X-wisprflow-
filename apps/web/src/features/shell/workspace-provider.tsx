"use client";

import {
  formatPaiseAsRupees,
  getCatalogForPreset,
  STARTER_CUSTOMERS,
  type AuthLoginResponse,
  type BootstrapCustomer,
  type BootstrapProduct,
  type CashRegisterSummary,
  type SandboxParseResult,
  type SeedCustomer,
  type ShopOnboardingResponse,
  type ShopSummary,
  type StorePreset
} from "@voicekhata/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react";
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
import type { AppLocale } from "../../messages/translations";
import type { CounterActiveCartBridge, CounterShopContext } from "../playground/counter-bench.types";
import {
  buildCommitRequestFromDraft,
  getSyncCounts,
  runOfflineSync,
  type SyncCounts
} from "../sync/sync-engine";

const emptySubscribe = () => () => {};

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

export interface WorkspaceContextValue {
  isHydrated: boolean;
  session: AuthSession | null;
  activeShop: ShopSummary | null;
  locale: AppLocale;
  setLocale: (next: AppLocale) => void;
  sandboxPreset: StorePreset;
  setSandboxPreset: (next: StorePreset) => void;
  activePreset: StorePreset;
  isOnline: boolean;
  cachedProducts: BootstrapProduct[];
  cachedCustomers: BootstrapCustomer[];
  bootstrapRegister: CashRegisterSummary | null;
  syncCounts: SyncCounts;
  isSyncing: boolean;
  syncDrawerOpen: boolean;
  setSyncDrawerOpen: (open: boolean) => void;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  authView: "login" | "onboarding";
  setAuthView: (view: "login" | "onboarding") => void;
  workspaceNotice: string | null;
  setWorkspaceNotice: (msg: string | null) => void;
  refreshSyncCounts: (shopId?: string) => Promise<void>;
  hydrateShopCaches: (shopId: string, onlineNow: boolean) => Promise<void>;
  triggerBackgroundSync: (shopId: string) => Promise<void>;
  handleAuthSuccess: (result: AuthLoginResponse | ShopOnboardingResponse) => Promise<void>;
  handleSignOut: () => Promise<void>;
  shopContext: CounterShopContext | undefined;
  injectedCatalogContext:
    | {
        catalog: SandboxParseResult["candidateSkus"];
        customers: SeedCustomer[];
      }
    | undefined;
  handleBillCommitFromDialog: (
    bill: GeneratedBill,
    bridge: CounterActiveCartBridge
  ) => Promise<void>;
  handleCommitSuccess: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [session, setSession] = useState<AuthSession | null>(null);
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

  const handleAuthSuccess = useCallback(
    async (result: AuthLoginResponse | ShopOnboardingResponse) => {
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
    },
    [hydrateShopCaches, isOnline, triggerBackgroundSync]
  );

  const handleSignOut = useCallback(async () => {
    await logoutSession();
    setSession(null);
    setCachedProducts([]);
    setCachedCustomers([]);
    setBootstrapRegister(null);
    await refreshSyncCounts(undefined);
    setWorkspaceNotice("Switched to Local Sandbox mode.");
    setTimeout(() => setWorkspaceNotice(null), 3500);
  }, [refreshSyncCounts]);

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
          if (
            err instanceof ApiError &&
            (err.status === 400 || err.status === 409 || err.status === 422)
          ) {
            setWorkspaceNotice(`Commit blocked: ${err.message}`);
            throw err;
          }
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

  const handleCommitSuccess = useCallback(async () => {
    if (activeShop) {
      await hydrateShopCaches(activeShop.id, isOnline);
    }
  }, [activeShop, hydrateShopCaches, isOnline]);

  const value: WorkspaceContextValue = {
    isHydrated,
    session,
    activeShop,
    locale,
    setLocale,
    sandboxPreset,
    setSandboxPreset,
    activePreset,
    isOnline,
    cachedProducts,
    cachedCustomers,
    bootstrapRegister,
    syncCounts,
    isSyncing,
    syncDrawerOpen,
    setSyncDrawerOpen,
    authModalOpen,
    setAuthModalOpen,
    authView,
    setAuthView,
    workspaceNotice,
    setWorkspaceNotice,
    refreshSyncCounts,
    hydrateShopCaches,
    triggerBackgroundSync,
    handleAuthSuccess,
    handleSignOut,
    shopContext,
    injectedCatalogContext,
    handleBillCommitFromDialog,
    handleCommitSuccess
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  }
  return ctx;
}
