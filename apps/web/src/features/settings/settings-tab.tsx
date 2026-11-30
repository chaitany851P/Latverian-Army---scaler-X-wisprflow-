"use client";

import type { GstMode, LocaleCode } from "@voicekhata/shared";
import { CheckCircle2, Globe, Settings } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { checkShopSlug, updateShopSettings } from "../../lib/api-client";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { useWorkspace } from "../shell/workspace-provider";

export function SettingsTab() {
  const { activeShop, locale, setLocale, updateActiveShopInSession } = useWorkspace();
  const ent = getEnterpriseLabels(locale);
  const fl = getFeatureLabels(locale);

  const [name, setName] = useState(activeShop?.name ?? "");
  const [slug, setSlug] = useState(activeShop?.slug ?? "");
  const [customDomain, setCustomDomain] = useState(activeShop?.customDomain ?? "");
  const [defaultLanguage, setDefaultLanguage] = useState<LocaleCode>(activeShop?.defaultLanguage ?? "en");
  const [timezone, setTimezone] = useState(activeShop?.timezone ?? "Asia/Kolkata");
  const [gstMode, setGstMode] = useState<GstMode>(activeShop?.gstMode ?? "unregistered");
  const [gstin, setGstin] = useState(activeShop?.gstin ?? "");
  const [upiVpa, setUpiVpa] = useState(activeShop?.upiVpa ?? "");
  const [expiryAlertDays, setExpiryAlertDays] = useState(String(activeShop?.expiryAlertDays ?? 5));

  const [slugState, setSlugState] = useState<"idle" | "available" | "taken">("idle");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!activeShop) return;
    setName(activeShop.name);
    setSlug(activeShop.slug ?? "");
    setCustomDomain(activeShop.customDomain ?? "");
    setDefaultLanguage(activeShop.defaultLanguage);
    setTimezone(activeShop.timezone ?? "Asia/Kolkata");
    setGstMode(activeShop.gstMode);
    setGstin(activeShop.gstin ?? "");
    setUpiVpa(activeShop.upiVpa ?? "");
    setExpiryAlertDays(String(activeShop.expiryAlertDays));
  }, [activeShop]);

  useEffect(() => {
    const clean = slug.trim();
    if (!clean || clean === activeShop?.slug) {
      setSlugState("idle");
      return;
    }
    const timer = setTimeout(() => {
      void checkShopSlug(clean)
        .then((res) => setSlugState(res.available ? "available" : "taken"))
        .catch(() => setSlugState("idle"));
    }, 300);
    return () => clearTimeout(timer);
  }, [activeShop?.slug, slug]);

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await updateShopSettings({
        name: name.trim(),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        customDomain: customDomain.trim() ? customDomain.trim().toLowerCase() : null,
        defaultLanguage,
        timezone: timezone.trim(),
        gstMode,
        gstin: gstin.trim() ? gstin.trim().toUpperCase() : null,
        upiVpa: upiVpa.trim() ? upiVpa.trim() : null,
        expiryAlertDays: Math.max(1, Math.min(365, Number(expiryAlertDays || "5")))
      });
      updateActiveShopInSession(res.shop);
      setLocale(res.shop.defaultLanguage as AppLocale);
      setNotice(ent.settings.savedToast);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="space-y-6 px-4 py-6 sm:px-6">
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-stone-950">
          <Settings className="h-6 w-6 text-emerald-700" aria-hidden="true" />
          {ent.settings.title}
        </h1>
        <p className="mt-1 text-sm text-stone-600">{ent.settings.subtitle}</p>
      </section>

      {errorMsg ? (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">
          {errorMsg}
        </div>
      ) : null}

      {notice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSave(e)} className="space-y-5 rounded-2xl border border-stone-200 bg-white p-6 shadow-xs">
        <h2 className="flex items-center gap-2 text-lg font-bold text-stone-950">
          <Globe className="h-5 w-5 text-emerald-700" />
          {ent.settings.shopIdentityTitle}
        </h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.shopNameLabel}</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm font-semibold"
            />
          </label>

          <label className="space-y-1">
            <span className="flex items-center justify-between text-xs font-semibold uppercase text-stone-600">
              <span>{ent.settings.shopSlugLabel}</span>
              {slugState === "available" ? (
                <span className="text-emerald-700">{ent.settings.slugAvailable}</span>
              ) : slugState === "taken" ? (
                <span className="text-red-700">{ent.settings.slugTaken}</span>
              ) : null}
            </span>
            <input
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm font-semibold"
            />
          </label>
        </div>

        <div className="rounded-xl border border-stone-200 bg-[#FAF9F6] px-4 py-3 text-xs text-stone-700">
          <span className="font-bold">{ent.settings.subdomainPreviewLabel}:</span>{" "}
          <span className="vk-mono-num font-semibold text-emerald-800">
            https://{slug || "my-shop"}.munimji.app
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.customDomainLabel}</span>
            <input
              type="text"
              value={customDomain}
              onChange={(e) => setCustomDomain(e.target.value)}
              placeholder={ent.settings.customDomainPlaceholder}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.defaultLanguageLabel}</span>
            <select
              value={defaultLanguage}
              onChange={(e) => setDefaultLanguage(e.target.value as LocaleCode)}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
            >
              {SUPPORTED_LOCALES.map((loc) => (
                <option key={loc.code} value={loc.code}>
                  {loc.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.timezoneLabel}</span>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
            >
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
              <option value="Asia/Dubai">Asia/Dubai (GST)</option>
              <option value="UTC">UTC</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.gstModeLabel}</span>
            <select
              value={gstMode}
              onChange={(e) => setGstMode(e.target.value as GstMode)}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold"
            >
              <option value="unregistered">{fl.onboarding.gstUnregistered}</option>
              <option value="composition">{fl.onboarding.gstComposition}</option>
              <option value="regular">{fl.onboarding.gstRegular}</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.gstinLabel}</span>
            <input
              type="text"
              value={gstin}
              onChange={(e) => setGstin(e.target.value.toUpperCase())}
              className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.upiVpaLabel}</span>
            <input
              type="text"
              value={upiVpa}
              onChange={(e) => setUpiVpa(e.target.value)}
              placeholder="shop@upi"
              className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs font-semibold uppercase text-stone-600">{ent.settings.expiryAlertDaysLabel}</span>
            <input
              type="number"
              min="1"
              max="365"
              value={expiryAlertDays}
              onChange={(e) => setExpiryAlertDays(e.target.value)}
              className="vk-mono-num min-h-[44px] w-full rounded-xl border border-stone-300 px-3.5 text-sm font-bold"
            />
          </label>
        </div>

        <Button type="submit" disabled={saving} className="min-h-[46px] px-6">
          {ent.settings.saveSettingsBtn}
        </Button>
      </form>
    </main>
  );
}
