"use client";

import { formatPaiseAsRupees, StorePresetSchema } from "@voicekhata/shared";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  CloudOff,
  Languages,
  LogIn,
  LogOut,
  MessageSquareText,
  Mic,
  Package,
  RefreshCw,
  Sparkles,
  Store,
  Wallet,
  Wifi,
  WifiOff
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import { getFeatureLabels } from "../../messages/feature-translations";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { AuthGate } from "../auth/auth-gate";
import { OnboardingWizard } from "../onboarding/onboarding-wizard";
import { OfflineSyncDrawer } from "../sync/offline-sync-drawer";
import { useWorkspace } from "./workspace-provider";

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/" || pathname === "/counter";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const {
    activeShop,
    locale,
    setLocale,
    sandboxPreset,
    setSandboxPreset,
    isOnline,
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
    refreshSyncCounts,
    hydrateShopCaches,
    handleAuthSuccess,
    handleSignOut
  } = useWorkspace();

  const labels = getFeatureLabels(locale);
  const totalBadgeCount = syncCounts.pendingCount + syncCounts.needsAttentionCount;

  const navItems: Array<{
    href: string;
    label: string;
    icon: typeof Mic;
  }> = [
    { href: "/", label: labels.tabs.counter, icon: Mic },
    { href: "/qa", label: labels.tabs.qa, icon: MessageSquareText },
    { href: "/khata", label: labels.tabs.khata, icon: BookOpen },
    { href: "/inventory", label: labels.tabs.inventory, icon: Package },
    { href: "/galla", label: labels.tabs.galla, icon: Wallet },
    { href: "/copilot", label: labels.tabs.copilot, icon: Sparkles }
  ];

  return (
    <div className="min-h-screen bg-[#F7F6F2] pb-24 text-stone-900 md:pb-12">
      <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-3 focus-visible:outline-none">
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
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wider ${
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
                  {activeShop ? labels.common.livePos : labels.common.sandbox}
                </span>
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-stone-500">
                <Store className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                {activeShop ? (
                  <span className="font-semibold text-stone-800">
                    {activeShop.name} · {labels.presets[activeShop.presetType]}
                  </span>
                ) : (
                  <span>
                    {labels.common.sandbox} · {labels.presets[sandboxPreset]}
                  </span>
                )}
              </p>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {activeShop && bootstrapRegister ? (
              <Link
                href="/galla"
                className="hidden items-center gap-2 rounded-xl border border-stone-200 bg-[#F7F6F2] px-3 py-2 text-left transition-colors hover:border-stone-300 lg:inline-flex"
              >
                <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                  {labels.common.gallaShort}
                </span>
                <span className="vk-mono-num text-sm font-bold text-stone-900">
                  ₹{formatPaiseAsRupees(bootstrapRegister.expectedCashPaise)}
                </span>
              </Link>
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
                    {labels.presets[p]}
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

        {/* Desktop Route Navigation Bar */}
        <div className="hidden border-t border-stone-200/80 bg-[#FAF9F6] md:block">
          <nav
            aria-label="Workspace Sections"
            className="mx-auto flex max-w-7xl items-center gap-1 px-4 sm:px-6"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isRouteActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative inline-flex min-h-[46px] items-center gap-2 border-b-2 px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${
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
                </Link>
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
            <span>{labels.common.offlineModeBanner}</span>
          </div>
        </div>
      ) : null}

      <div className="mx-auto max-w-7xl">{children}</div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-stone-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        <div className="mx-auto grid max-w-xl grid-cols-6 gap-0.5 px-1.5 py-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isRouteActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition-colors ${
                  active
                    ? "bg-emerald-50 text-emerald-800"
                    : "text-stone-600 hover:bg-stone-100"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? "text-emerald-700" : "text-stone-500"}`}
                  aria-hidden="true"
                />
                <span className="max-w-full truncate">{item.label.split(" / ")[0]}</span>
              </Link>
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
            {labels.auth.subtitle}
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
