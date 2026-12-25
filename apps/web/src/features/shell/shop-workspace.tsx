"use client";

import { formatPaiseAsRupees, StorePresetSchema } from "@voicekhata/shared";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  CloudOff,
  Menu,
  Languages,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MessageSquareText,
  Mic,
  Package,
  RefreshCw,
  Settings,
  Sparkles,
  Store,
  Wallet,
  Wifi,
  WifiOff
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle
} from "../../components/ui/dialog";
import { resendVerificationEmail } from "../../lib/api-client";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { AuthGate } from "../auth/auth-gate";
import { OnboardingWizard } from "../onboarding/onboarding-wizard";
import { OfflineSyncDrawer } from "../sync/offline-sync-drawer";
import { useWorkspace } from "./workspace-provider";

const PUBLIC_ROUTES = new Set(["/", "/login", "/signup", "/verify-email"]);

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/counter") {
    return pathname === "/counter";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const {
    isHydrated,
    activeShop,
    authUser,
    locale,
    setLocale,
    sandboxPreset,
    setSandboxPreset,
    isOnline,
    bootstrapRegister,
    bootstrapError,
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

  const [resendingMail, setResendingMail] = useState(false);
  const [resentMsg, setResentMsg] = useState<string | null>(null);

  // Public marketing & auth routes use their own self-contained layout
  if (PUBLIC_ROUTES.has(pathname)) {
    return <>{children}</>;
  }

  const labels = getFeatureLabels(locale);
  const ent = getEnterpriseLabels(locale);

  // Prevent pre-hydration flash of protected route components before checking localStorage session
  if (!isHydrated) {
    return <div className="min-h-screen bg-[#F7F6F2]" />;
  }

  // Protected route gate for unauthenticated visitors
  if (!activeShop) {
    return (
      <div className="min-h-screen bg-[#F7F6F2] text-stone-900">
        <header className="border-b border-stone-200/90 bg-white/95">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <Link href="/" className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-xs">
                <Store className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-xl font-extrabold tracking-tight text-stone-950">
                  MunimJi
                </h1>
                <p className="text-xs font-medium text-stone-500">{ent.brandTagline}</p>
              </div>
            </Link>
            <div className="flex items-center gap-2">
              <Link href="/login">
                <Button type="button" className="min-h-[40px] px-4 text-sm">
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  {ent.nav.login}
                </Button>
              </Link>
              <Link href="/signup">
                <Button type="button" variant="outline" className="min-h-[40px] px-4 text-sm">
                  {ent.nav.signup}
                </Button>
              </Link>
            </div>
          </div>
        </header>
        <div className="mx-auto mt-12 max-w-md px-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-7 text-center shadow-xs">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <Lock className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-xl font-extrabold text-stone-950">{ent.auth.protectedTitle}</h2>
            <p className="mt-2 text-sm text-stone-600">{ent.auth.protectedBody}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link href="/login">
                <Button type="button" className="min-h-[44px] px-5">
                  {ent.nav.login}
                </Button>
              </Link>
              <Link href="/signup">
                <Button type="button" variant="outline" className="min-h-[44px] px-5">
                  {ent.nav.signup}
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }
  const totalBadgeCount = syncCounts.pendingCount + syncCounts.needsAttentionCount;

  const navItems: Array<{
    href: string;
    label: string;
    icon: typeof Mic;
  }> = [
    { href: "/counter", label: ent.nav.counter, icon: Mic },
    { href: "/qa", label: ent.nav.qa, icon: MessageSquareText },
    { href: "/khata", label: ent.nav.khata, icon: BookOpen },
    { href: "/inventory", label: ent.nav.inventory, icon: Package },
    { href: "/galla", label: ent.nav.galla, icon: Wallet },
    { href: "/copilot", label: ent.nav.copilot, icon: Sparkles },
    { href: "/analysis", label: ent.nav.analysis, icon: BarChart3 },
    { href: "/settings", label: ent.nav.settings, icon: Settings }
  ];

  const handleResendVerification = async () => {
    if (!authUser?.email) return;
    setResendingMail(true);
    try {
      await resendVerificationEmail(authUser.email);
      setResentMsg(ent.auth.resentOk);
    } finally {
      setResendingMail(false);
    }
  };

  return (
    <div className="shop-desk min-h-screen bg-[#f8f8f6] pb-24 text-stone-900 md:pb-12 xl:pl-56">
      <a className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:z-50 focus:bg-white focus:p-3" href="#shop-view">
        {locale === "hi" ? "मुख्य भाग पर जाएँ" : "Skip to content"}
      </a>
      <header className="z-30 border-b border-stone-200/90 bg-white xl:sticky xl:top-0">
        <div className="fixed inset-y-0 left-0 hidden w-56 flex-col overflow-y-auto border-r border-stone-200 bg-white px-4 py-5 text-stone-900 xl:flex">
          <Link href="/counter" className="mb-8 flex items-center gap-3 px-2 text-2xl font-bold tracking-tight">
            <span className="grid size-9 place-items-center rounded-md bg-emerald-800 text-white"><Store aria-hidden="true" className="size-5" /></span>
            MunimJi
          </Link>
          <div className="mb-5 border-y border-stone-200 px-2 py-4">
            <p className="break-words font-semibold">{activeShop.name}</p>
            <p className="mt-1 text-sm text-stone-600">{labels.presets[activeShop.presetType]}</p>
          </div>
          <nav aria-label={locale === "hi" ? "दुकान" : "Shop"} className="space-y-1">
            {navItems.map(({href,label,icon: Icon}) => {
              const active = isRouteActive(pathname, href);
              return <Link key={href} href={href} aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 px-3 text-sm ${active ? "bg-emerald-50 font-bold text-emerald-900" : "font-medium text-stone-700 hover:bg-stone-100"}`}>
                <Icon className="size-[18px] shrink-0" aria-hidden="true" />{label}
              </Link>;
            })}
          </nav>
        </div>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <h1 className="hidden text-xl font-bold tracking-tight xl:block">
            {navItems.find(item => isRouteActive(pathname, item.href))?.label ?? activeShop.name}
          </h1>
          <Link href="/counter" className="flex items-center gap-3 xl:hidden">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-xs">
              <Store className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-extrabold tracking-tight text-stone-950 sm:text-2xl">
                  MunimJi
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
                {activeShop ? (
                  <span className="font-semibold text-stone-800">
                    {activeShop.name} · {labels.presets[activeShop.presetType]}
                    {activeShop.slug ? ` · /${activeShop.slug}` : ""}
                  </span>
                ) : (
                  <span>
                    {labels.common.sandbox} · {labels.presets[sandboxPreset]}
                  </span>
                )}
              </p>
            </div>
          </Link>

          <div className="flex max-w-full flex-wrap items-center gap-2">
            {activeShop && bootstrapRegister ? (
              <Link
                href="/galla"
                className="hidden items-center gap-2 rounded-xl border border-stone-200 bg-[#F7F6F2] px-3 py-2 text-left transition-colors hover:border-stone-300 lg:inline-flex"
              >
                <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                  {labels.common.gallaShort}
                </span>
                <span
                  className={`vk-mono-num text-sm font-bold ${
                    bootstrapRegister.isBelowThreshold ? "text-red-700" : "text-stone-900"
                  }`}
                >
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
                className="max-w-32 cursor-pointer bg-transparent text-sm font-semibold text-stone-900 focus:outline-none sm:max-w-none"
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
                onChange={(e) => setSandboxPreset(StorePresetSchema.parse(e.target.value))}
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
              <span className="sr-only sm:not-sr-only">{isOnline ? labels.sync.onlineLabel : labels.sync.offlineLabel}</span>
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
                onClick={() =>
                  void handleSignOut().then(() => {
                    router.push("/login");
                  })
                }
                className="min-h-[44px] px-3.5 text-sm"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">{ent.nav.logout}</span>
              </Button>
            ) : (
              <Link href="/login">
                <Button type="button" className="min-h-[44px] px-4 text-sm">
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  {ent.nav.login}
                </Button>
              </Link>
            )}
          </div>
        </div>

        {/* Desktop Route Navigation Bar */}
        <div className="hidden border-t border-stone-200/80 bg-white md:block xl:hidden">
          <nav
            aria-label="Workspace Sections"
            className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-4 sm:px-6"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isRouteActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative inline-flex min-h-[46px] shrink-0 items-center gap-2 border-b-2 px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${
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

      {authUser && !authUser.emailVerified ? (
        <div className="mx-auto mt-3 max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950">
            <div className="flex items-center gap-2 font-medium">
              <Mail className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <span>
                <strong>{ent.auth.verifyBannerTitle}:</strong> {ent.auth.verifyBannerBody}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {resentMsg ? (
                <span className="text-xs font-bold text-emerald-700">{resentMsg}</span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={resendingMail}
                  onClick={() => void handleResendVerification()}
                >
                  {resendingMail ? ent.auth.resending : ent.auth.resendBtn}
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {bootstrapError ? (
        <div className="mx-auto mt-3 max-w-7xl px-4 sm:px-6">
          <div className="flex items-center gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
            <span>{locale === "hi" ? "दुकान का ताज़ा डेटा नहीं मिला। कनेक्शन जाँचें।" : "Couldn’t refresh shop data. Check your connection."}</span>
          </div>
        </div>
      ) : null}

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

      <div id="shop-view" tabIndex={-1} className="mx-auto max-w-7xl">
        {isHydrated && !activeShop ? (
          <div className="mx-auto mt-10 max-w-md px-4">
            <div className="rounded-2xl border border-stone-200 bg-white p-7 text-center shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
                <Lock className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-xl font-extrabold text-stone-950">{ent.auth.protectedTitle}</h2>
              <p className="mt-2 text-sm text-stone-600">{ent.auth.protectedBody}</p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Link href="/login">
                  <Button type="button" className="min-h-[44px] px-5">
                    {ent.nav.login}
                  </Button>
                </Link>
                <Link href="/signup">
                  <Button type="button" variant="outline" className="min-h-[44px] px-5">
                    {ent.nav.signup}
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        ) : (
          children
        )}
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-stone-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        <div className="mx-auto grid max-w-xl grid-cols-5 items-center gap-0.5 px-1 py-1.5 pb-[max(6px,env(safe-area-inset-bottom))]">
          {navItems.slice(0,4).map((item) => {
            const Icon = item.icon;
            const active = isRouteActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[48px] min-w-[60px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition-colors ${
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
          <Dialog>
            <DialogTrigger className="flex min-h-12 flex-col items-center justify-center gap-1 text-xs font-semibold">
              <Menu className="size-5" aria-hidden="true" />
              {locale === "hi" ? "और" : "More"}
            </DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto">
              <DialogTitle className="mb-4 mr-8 font-bold">{activeShop.name}</DialogTitle>
              <DialogDescription className="sr-only">{locale === "hi" ? "दुकान" : "Shop navigation"}</DialogDescription>
              {navItems.map(({href,label,icon: Icon}) => (
                <DialogClose key={href} asChild>
                  <Link href={href} aria-current={isRouteActive(pathname, href) ? "page" : undefined}
                    className="flex min-h-12 items-center gap-3 border-t border-stone-200 text-sm aria-[current=page]:font-bold aria-[current=page]:text-emerald-800">
                    <Icon aria-hidden="true" className="size-5" />{label}
                  </Link>
                </DialogClose>
              ))}
            </DialogContent>
          </Dialog>
        </div>
      </nav>

      {/* Auth / Store Onboarding Modal */}
      <Dialog open={authModalOpen} onOpenChange={setAuthModalOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogTitle className="sr-only">
            {authView === "login" ? labels.auth.title : labels.onboarding.title}
          </DialogTitle>
          <DialogDescription className="sr-only">{labels.auth.subtitle}</DialogDescription>
          {authView === "login" ? (
            <AuthGate
              locale={locale}
              onAuthenticated={handleAuthSuccess}
              onOpenOnboarding={() => setAuthView("onboarding")}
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
