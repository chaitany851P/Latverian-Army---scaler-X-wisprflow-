"use client";

import { rupeesToPaise, type LocaleCode, type StorePreset } from "@voicekhata/shared";
import { CheckCircle2, Languages, Sparkles, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, checkShopSlug, signupWithEmail } from "../../lib/api-client";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { useWorkspace } from "../shell/workspace-provider";

const PRESET_OPTIONS: StorePreset[] = [
  "kirana",
  "dairy",
  "produce",
  "stationery",
  "general",
  "mini_supermarket"
];

export function SignupView() {
  const router = useRouter();
  const { isHydrated, activeShop, locale, setLocale, handleAuthSuccess } = useWorkspace();
  const ent = getEnterpriseLabels(locale);
  const feat = getFeatureLabels(locale);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shopName, setShopName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugStatus, setSlugStatus] = useState<"idle" | "available" | "taken">("idle");
  const [presetType, setPresetType] = useState<StorePreset>("kirana");
  const [defaultLanguage, setDefaultLanguage] = useState<LocaleCode>(locale);
  const [openingRupees, setOpeningRupees] = useState("0");
  const [seedDemoData, setSeedDemoData] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dbUnavailableMsg, setDbUnavailableMsg] = useState<string | null>(null);
  const [createdPreviewUrl, setCreatedPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (isHydrated && activeShop && !createdPreviewUrl) {
      router.replace("/counter");
    }
  }, [activeShop, createdPreviewUrl, isHydrated, router]);

  useEffect(() => {
    const clean = slug.trim().replace(/^-+|-+$/g, "");
    if (clean.length < 2 || dbUnavailableMsg !== null) {
      setSlugStatus("idle");
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void checkShopSlug(clean)
        .then((res) => {
          if (!cancelled) {
            setSlugStatus(res.available ? "available" : "taken");
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setSlugStatus("idle");
          if (err instanceof ApiError && (err.status >= 500 || err.code.startsWith("DB_"))) {
            setDbUnavailableMsg(err.message);
          }
        });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [dbUnavailableMsg, slug]);

  if (isHydrated && activeShop && !createdPreviewUrl) {
    return <div className="min-h-screen bg-[#F7F6F2]" />;
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    const openingNum = Number(openingRupees || "0");
    if (!Number.isFinite(openingNum) || openingNum < 0) {
      setErrorMsg("Opening Galla cash must be ₹0 or higher.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await signupWithEmail({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        shopName: shopName.trim(),
        ...(slug.trim().length >= 2 ? { slug: slug.trim() } : {}),
        presetType,
        defaultLanguage,
        openingCashPaise: rupeesToPaise(openingNum),
        seedDemoData
      });
      await handleAuthSuccess(res);
      if (res.verificationPreviewUrl) {
        setCreatedPreviewUrl(res.verificationPreviewUrl);
      } else {
        router.push("/counter");
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Unable to connect to M.U.N.I.M.J.I. API. Check backend connectivity.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F6F2] px-4 py-8 text-stone-900">
      <div className="mx-auto flex max-w-lg items-center justify-between pb-6">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-700 text-white">
            <Store className="h-5 w-5" aria-hidden="true" />
          </div>
          <span className="text-xl font-extrabold text-stone-950">{ent.brandName}</span>
        </Link>

        <div className="flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-2.5 py-1.5">
          <Languages className="h-4 w-4 text-stone-500" aria-hidden="true" />
          <select
            aria-label="Language"
            value={locale}
            onChange={(e) => {
              const next = e.target.value as AppLocale;
              setLocale(next);
              setDefaultLanguage(next);
            }}
            className="cursor-pointer bg-transparent text-xs font-semibold text-stone-900 focus:outline-none"
          >
            {SUPPORTED_LOCALES.map((loc) => (
              <option key={loc.code} value={loc.code}>
                {loc.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mx-auto max-w-lg rounded-2xl border border-stone-200 bg-white p-6 shadow-xs sm:p-8">
        {createdPreviewUrl ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-emerald-700">
              <CheckCircle2 className="h-6 w-6" />
              <h2 className="text-xl font-extrabold text-stone-950">{ent.auth.verifyBannerTitle}</h2>
            </div>
            <p className="text-sm text-stone-600">{ent.auth.verifyBannerBody}</p>
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs break-all">
              <a href={createdPreviewUrl} className="font-semibold text-emerald-700 underline">
                {createdPreviewUrl}
              </a>
            </div>
            <Button type="button" onClick={() => router.push("/counter")} className="w-full min-h-[46px]">
              {ent.auth.goToDashboard}
            </Button>
          </div>
        ) : (
          <>
            <div className="border-b border-stone-200 pb-4">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {ent.brandName}
              </div>
              <h1 className="mt-2.5 text-xl font-extrabold tracking-tight text-stone-950">
                {ent.auth.signupTitle}
              </h1>
              <p className="mt-1 text-sm text-stone-600">{ent.auth.signupSubtitle}</p>
            </div>

            {errorMsg || dbUnavailableMsg ? (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
              >
                {errorMsg ?? dbUnavailableMsg}
              </div>
            ) : null}

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    {ent.auth.fullNameLabel}
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Rajesh Patel"
                    className="mt-1.5 w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    {ent.auth.emailLabel}
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@myshop.com"
                    className="mt-1.5 w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                  {ent.auth.passwordLabel}
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 8 characters"
                  className="mt-1.5 w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    {ent.auth.shopNameLabel}
                  </label>
                  <input
                    type="text"
                    required
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="Patel Super Mart"
                    className="mt-1.5 w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                      {ent.auth.shopSlugLabel}
                    </label>
                    {slugStatus === "available" ? (
                      <span className="text-[11px] font-bold text-emerald-700">{ent.settings.slugAvailable}</span>
                    ) : slugStatus === "taken" ? (
                      <span className="text-[11px] font-bold text-red-700">{ent.settings.slugTaken}</span>
                    ) : null}
                  </div>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
                    placeholder="patel-super-mart"
                    className="mt-1.5 w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    {ent.auth.presetLabel}
                  </label>
                  <select
                    value={presetType}
                    onChange={(e) => setPresetType(e.target.value as StorePreset)}
                    className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
                  >
                    {PRESET_OPTIONS.map((p) => (
                      <option key={p} value={p}>
                        {feat.presets[p]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    {ent.auth.languageLabel}
                  </label>
                  <select
                    value={defaultLanguage}
                    onChange={(e) => setDefaultLanguage(e.target.value as LocaleCode)}
                    className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
                  >
                    {SUPPORTED_LOCALES.map((loc) => (
                      <option key={loc.code} value={loc.code}>
                        {loc.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    {ent.auth.openingBalanceLabel}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={openingRupees}
                    onChange={(e) => setOpeningRupees(e.target.value)}
                    className="vk-mono-num mt-1.5 w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm font-semibold focus:border-emerald-700 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-3 text-xs text-stone-600">
                <p className="font-semibold text-stone-800">{ent.auth.coldStartNote}</p>
                <label className="mt-2 flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={seedDemoData}
                    onChange={(e) => setSeedDemoData(e.target.checked)}
                    className="h-4 w-4 rounded border-stone-300 text-emerald-700"
                  />
                  <span>{ent.auth.seedDemoOptIn}</span>
                </label>
              </div>

              <Button type="submit" disabled={submitting} className="min-h-[48px] w-full text-sm font-bold">
                {submitting ? feat.common.saving : ent.auth.createAccountBtn}
              </Button>
            </form>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 pt-4 text-sm">
              <span className="text-stone-600">{ent.auth.hasAccountPrompt}</span>
              <Link href="/login" className="font-bold text-emerald-700 hover:text-emerald-800">
                {ent.nav.login}
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
