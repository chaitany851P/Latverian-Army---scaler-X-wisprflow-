"use client";

import { ArrowRight, BarChart3, BookOpen, CheckCircle2, Languages, Mic, Package, Sparkles, Store, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatPaiseAsRupees, parseSandboxUtterance } from "@voicekhata/shared";
import { buttonVariants } from "../../components/ui/button";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { useWorkspace } from "../shell/workspace-provider";

const FEATURE_ICONS = [Mic, Package, Wallet, BookOpen, Sparkles, BarChart3];

function SampleReceipt({ hindi }: { hindi: boolean }) {
  const samples = [
    ["हिन्दी", "दो किलो चावल और आधा किलो चीनी"],
    ["Hinglish", "डेढ़ kilo atta aur 500 gram sugar"],
    ["English", "2 kg rice and 1 kg sugar"]
  ] as const;
  const [index, choose] = useState(0);
  const order = samples[index]?.[1] ?? samples[0][1];
  const parsed = parseSandboxUtterance(order, "kirana");
  return (
    <section aria-label={hindi ? "नमूना बिल" : "Sample receipt"} className="rounded-[28px] bg-[#103a31] p-4 text-white shadow-[0_22px_44px_-20px_#103a3155] sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-semibold">{hindi ? "नमूना बिल" : "Sample bill"}</span>
        <div className="flex rounded-xl bg-black/20 p-1">
          {samples.map(([name], i) => <button key={name} type="button" aria-pressed={i === index}
            onClick={() => choose(i)}
            className="min-h-10 cursor-pointer rounded-lg px-2 text-sm font-semibold text-emerald-50 hover:bg-white/10 aria-pressed:bg-[#b3f5bf] aria-pressed:text-[#103a31] sm:px-3">{name}</button>)}
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <div className="flex min-h-32 items-center gap-4 py-6">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white/10 text-[#b3f5bf]"><Mic aria-hidden="true" /></span>
          <p className="text-xl font-medium leading-relaxed sm:text-2xl" lang={index === 2 ? "en" : "hi"}>“{order}”</p>
        </div>
        <div className="rounded-2xl bg-white px-5 py-2 text-stone-950">
          {parsed.draft.items.map(item => (
            <div key={item.skuId} className="flex items-center justify-between gap-4 py-3.5">
              <div><p className="font-semibold">{item.canonicalName}</p>
                <p className="text-sm text-stone-600">{item.quantityBase / 1000} kg × ₹{formatPaiseAsRupees(item.unitPricePaise)}</p>
              </div>
              <strong className="tabular-nums">₹{formatPaiseAsRupees(item.lineTotalPaise)}</strong>
            </div>
          ))}
          <div className="flex items-center justify-between border-t border-dashed border-stone-300 py-4 font-semibold">
            {hindi ? "कुल" : "Total"}<span className="text-3xl font-bold tracking-tight text-emerald-900">₹{formatPaiseAsRupees(parsed.subtotalPaise)}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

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
    <div className="storefront min-h-screen bg-[#f4f7f6] text-stone-900">
      {/* Public Top Navigation */}
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link href="/" className="flex items-center gap-3" aria-label={labels.brandName}>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-xs">
              <Store className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <span className="text-xl font-extrabold tracking-tight text-stone-950">
                MunimJi
              </span>
            </div>
          </Link>

          <div className="flex max-w-full flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-2.5 py-2">
              <Languages className="h-4 w-4 text-stone-500" aria-hidden="true" />
              <select
                aria-label="Language"
                value={locale}
                onChange={(e) => setLocale(e.target.value as AppLocale)}
                className="max-w-28 cursor-pointer bg-transparent text-xs font-semibold text-stone-900 focus:outline-none sm:max-w-none sm:text-sm"
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.label}
                  </option>
                ))}
              </select>
            </div>

            <Link href="/login" className={buttonVariants({variant:"outline"})}>
              {labels.nav.login}
            </Link>
            <Link href="/signup" className={buttonVariants()}>
              {labels.nav.signup}
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 sm:px-6 sm:py-16 lg:grid-cols-2 lg:gap-14 lg:py-20">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-xs font-bold tracking-wide text-emerald-800">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {labels.landing.badge}
            </div>
            <h1 className="mt-5 text-balance text-4xl font-bold leading-[1.13] tracking-tight text-[#103a31] sm:text-[3.5rem]">
              {labels.landing.heroTitle}
            </h1>
            <p className="mt-4 text-base leading-relaxed text-stone-600 sm:text-lg">
              {labels.landing.heroSubtitle}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link href="/signup" className={buttonVariants({size:"lg"})}>
                {labels.landing.primaryCta}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link href="/login" className={buttonVariants({size:"lg",variant:"outline"})}>
                {labels.landing.loginCta}
              </Link>
            </div>

            <p className="mt-6 flex items-center gap-2 text-sm font-medium text-stone-600">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              {labels.landing.trustStrip}
            </p>
          </div>
          <SampleReceipt hindi={locale === "hi"} />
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
