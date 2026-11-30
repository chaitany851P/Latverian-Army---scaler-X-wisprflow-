"use client";

import { ArrowRight, BarChart3, BookOpen, CheckCircle2, Languages, Mic, Package, Sparkles, Store, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Button } from "../../components/ui/button";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { useWorkspace } from "../shell/workspace-provider";

const FEATURE_ICONS = [Mic, Package, Wallet, BookOpen, Sparkles, BarChart3];

export function LandingPage() {
  const router = useRouter();
  const { isHydrated, activeShop, locale, setLocale } = useWorkspace();
  const labels = getEnterpriseLabels(locale);

  useEffect(() => {
    if (isHydrated && activeShop) {
      router.replace("/counter");
    }
  }, [activeShop, isHydrated, router]);

  if (isHydrated && activeShop) {
    return <div className="min-h-screen bg-[#F7F6F2]" />;
  }

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-stone-900">
      {/* Public Top Navigation */}
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link href="/" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-xs">
              <Store className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <span className="text-xl font-extrabold tracking-tight text-stone-950">
                {labels.brandName}
              </span>
              <p className="hidden text-xs font-medium text-stone-500 sm:block">
                {labels.brandTagline}
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-2.5 py-2">
              <Languages className="h-4 w-4 text-stone-500" aria-hidden="true" />
              <select
                aria-label="Language"
                value={locale}
                onChange={(e) => setLocale(e.target.value as AppLocale)}
                className="cursor-pointer bg-transparent text-xs font-semibold text-stone-900 focus:outline-none sm:text-sm"
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.label}
                  </option>
                ))}
              </select>
            </div>

            <Link href="/login">
              <Button type="button" variant="outline" className="min-h-[40px] px-4 text-sm">
                {labels.nav.login}
              </Button>
            </Link>
            <Link href="/signup">
              <Button type="button" className="min-h-[40px] px-4 text-sm">
                {labels.nav.signup}
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main>
        <section className="mx-auto max-w-6xl px-4 pb-14 pt-12 sm:px-6 sm:pt-16">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-xs font-bold tracking-wide text-emerald-800">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {labels.landing.badge}
            </div>
            <h1 className="mt-5 text-3xl font-extrabold leading-tight tracking-tight text-stone-950 sm:text-5xl">
              {labels.landing.heroTitle}
            </h1>
            <p className="mt-4 text-base leading-relaxed text-stone-600 sm:text-lg">
              {labels.landing.heroSubtitle}
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
              <Link href="/signup">
                <Button type="button" className="min-h-[50px] px-6 text-base font-bold shadow-sm">
                  {labels.landing.primaryCta}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </Link>
              <Link href="/login">
                <Button type="button" variant="outline" className="min-h-[50px] px-6 text-base font-bold">
                  {labels.landing.loginCta}
                </Button>
              </Link>
            </div>

            <p className="mt-6 flex items-center justify-center gap-2 text-xs font-semibold text-stone-500">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              {labels.landing.trustStrip}
            </p>
          </div>
        </section>

        {/* Core Platform Capabilities Grid */}
        <section className="border-t border-stone-200/80 bg-white py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-2xl font-extrabold tracking-tight text-stone-950 sm:text-3xl">
                {labels.landing.featuresHeading}
              </h2>
              <p className="mt-2 text-sm text-stone-600 sm:text-base">
                {labels.landing.featuresSubheading}
              </p>
            </div>

            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {labels.landing.features.map((feat, idx) => {
                const Icon = FEATURE_ICONS[idx % FEATURE_ICONS.length] ?? Mic;
                return (
                  <div
                    key={feat.title}
                    className="rounded-2xl border border-stone-200 bg-[#FAF9F6] p-6 transition-colors hover:border-emerald-300"
                  >
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <h3 className="mt-4 text-base font-bold text-stone-950">{feat.title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-stone-600">{feat.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-stone-200 bg-[#F7F6F2] py-8 text-center text-xs text-stone-500">
        {labels.brandName} · {labels.brandTagline}
      </footer>
    </div>
  );
}
