"use client";

import { CommitActionBar } from "../counter-extensions/commit-action-bar";
import { CustomerRiskBanner } from "../counter-extensions/customer-risk-banner";
import { ExpenseConfirmCard } from "../counter-extensions/expense-confirm-card";
import { QueryResultCard } from "../counter-extensions/query-result-card";
import { QuickTapGrid } from "../counter-extensions/quick-tap-grid";
import { CopilotTab } from "../copilot/copilot-tab";
import { GallaTab } from "../galla/galla-tab";
import { InventoryTab } from "../inventory/inventory-tab";
import { KhataTab } from "../khata/khata-tab";
import { CounterBench } from "../playground/counter-bench";
import { VoiceQaTab } from "../qa/voice-qa-tab";
import { useWorkspace } from "./workspace-provider";

export function CounterRouteView() {
  const {
    locale,
    setLocale,
    activeShop,
    activePreset,
    isOnline,
    cachedProducts,
    cachedCustomers,
    bootstrapRegister,
    shopContext,
    injectedCatalogContext,
    refreshSyncCounts,
    hydrateShopCaches,
    handleBillCommitFromDialog,
    handleCommitSuccess
  } = useWorkspace();

  return (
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
            {...(activeShop && cachedProducts.length > 0 ? { products: cachedProducts } : {})}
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
  );
}

export function VoiceQaRouteView() {
  const {
    locale,
    activeShop,
    activePreset,
    isOnline,
    cachedProducts,
    cachedCustomers,
    bootstrapRegister
  } = useWorkspace();

  return (
    <VoiceQaTab
      locale={locale}
      preset={activePreset}
      isAuthenticated={Boolean(activeShop)}
      isOnline={isOnline}
      cachedProducts={cachedProducts}
      cachedCustomers={cachedCustomers}
      register={bootstrapRegister}
    />
  );
}

export function KhataRouteView() {
  const { locale, activeShop, cachedCustomers, isOnline, hydrateShopCaches, refreshSyncCounts } = useWorkspace();
  return (
    <main className="px-4 py-6 sm:px-6">
      <KhataTab
        locale={locale}
        initialCustomers={cachedCustomers}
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
  );
}

export function InventoryRouteView() {
  const {
    locale,
    activePreset,
    cachedProducts,
    cachedCategories,
    activeShop,
    isOnline,
    hydrateShopCaches,
    refreshSyncCounts
  } = useWorkspace();
  return (
    <main className="px-4 py-6 sm:px-6">
      <InventoryTab
        locale={locale}
        preset={activePreset}
        products={cachedProducts}
        categories={cachedCategories}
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
  );
}

export function GallaRouteView() {
  const { locale, bootstrapRegister, activeShop, isOnline, hydrateShopCaches, refreshSyncCounts } =
    useWorkspace();
  return (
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
  );
}

export function CopilotRouteView() {
  const { locale, activeShop, activePreset, cachedProducts, isOnline, hydrateShopCaches } = useWorkspace();
  return (
    <main className="px-4 py-6 sm:px-6">
      <CopilotTab
        locale={locale}
        preset={activePreset}
        products={cachedProducts}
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
  );
}
