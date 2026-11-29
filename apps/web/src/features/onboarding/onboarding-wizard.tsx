"use client";

import {
  GstModeSchema,
  LocaleCodeSchema,
  rupeesToPaise,
  type GstMode,
  type LocaleCode,
  type ShopOnboardingRequest,
  type ShopOnboardingResponse,
  type StorePreset
} from "@voicekhata/shared";
import { ArrowLeft, CheckCircle2, Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, onboardShop } from "../../lib/api-client";
import { getFeatureLabels } from "../../messages/feature-translations";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";

interface OnboardingWizardProps {
  locale: AppLocale;
  onOnboarded: (response: ShopOnboardingResponse) => void | Promise<void>;
  onBackToLogin: () => void;
  onContinueSandbox: () => void;
}

const PRESET_OPTIONS: Array<{ value: StorePreset; label: string }> = [
  { value: "kirana", label: "Kirana & Grocery" },
  { value: "dairy", label: "Dairy & Milk Booth" },
  { value: "produce", label: "Sabzi / Fruits & Produce" },
  { value: "stationery", label: "Stationery & Books" },
  { value: "general", label: "General Store" },
  { value: "mini_supermarket", label: "Mini Supermarket" }
];

const GST_MODE_LABELS: Record<GstMode, string> = {
  unregistered: "Unregistered (No GSTIN)",
  composition: "Composition Scheme",
  regular: "Regular GST Registered"
};

export function OnboardingWizard({
  locale,
  onOnboarded,
  onBackToLogin,
  onContinueSandbox
}: OnboardingWizardProps) {
  const labels = getFeatureLabels(locale);
  const [idempotencyKey] = useState<string>(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `onboard-${Date.now()}`
  );

  const [name, setName] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [pin, setPin] = useState("");
  const [presetType, setPresetType] = useState<StorePreset>("kirana");
  const [defaultLanguage, setDefaultLanguage] = useState<LocaleCode>(locale);
  const [gstMode, setGstMode] = useState<GstMode>("unregistered");
  const [gstin, setGstin] = useState("");
  const [upiVpa, setUpiVpa] = useState("");
  const [openingCashRupees, setOpeningCashRupees] = useState("1000.00");
  const [seedDemoData, setSeedDemoData] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedName = name.trim();
    const trimmedPhone = ownerPhone.trim();
    const trimmedPin = pin.trim();

    if (trimmedName.length < 2) {
      setErrorMsg("Shop name must be at least 2 characters.");
      return;
    }
    if (trimmedPhone.length < 8 || trimmedPhone.length > 20) {
      setErrorMsg("Enter a valid phone number (8–20 digits).");
      return;
    }
    if (!/^\d{4,6}$/.test(trimmedPin)) {
      setErrorMsg("PIN must be 4 to 6 digits.");
      return;
    }

    const parsedOpening = Number(openingCashRupees);
    if (!Number.isFinite(parsedOpening) || parsedOpening < 0) {
      setErrorMsg("Opening cash must be ₹0.00 or higher.");
      return;
    }

    const trimmedUpi = upiVpa.trim();
    const trimmedGstin = gstin.trim().toUpperCase();

    const payload: ShopOnboardingRequest = {
      idempotencyKey,
      name: trimmedName,
      presetType,
      defaultLanguage,
      gstMode,
      ownerPhone: trimmedPhone,
      pin: trimmedPin,
      openingCashPaise: rupeesToPaise(parsedOpening),
      seedDemoData,
      ...(trimmedUpi ? { upiVpa: trimmedUpi } : {}),
      ...(gstMode !== "unregistered" && trimmedGstin ? { gstin: trimmedGstin } : {})
    };

    setIsSubmitting(true);
    try {
      const response = await onboardShop(payload);
      await onOnboarded(response);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Unable to reach VoiceKhata API. You can continue in Local Sandbox.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
            60-Second Store Provisioning
          </span>
          <h2 className="mt-1 text-xl font-extrabold tracking-tight text-stone-950">
            {labels.onboarding.title}
          </h2>
          <p className="mt-0.5 text-sm text-stone-600">{labels.onboarding.subtitle}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={onBackToLogin}
          className="min-h-[42px] shrink-0 px-3 text-xs"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Login
        </Button>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
        >
          {errorMsg}
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-sm font-semibold text-stone-800">
            {labels.onboarding.shopNameLabel}
          </span>
          <input
            type="text"
            required
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={labels.onboarding.shopNamePlaceholder}
            className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-base text-stone-950 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
          />
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-stone-800">
              {labels.onboarding.phoneLabel}
            </span>
            <input
              type="tel"
              inputMode="tel"
              required
              value={ownerPhone}
              onChange={(e) => setOwnerPhone(e.target.value)}
              placeholder="9876543210"
              className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-base text-stone-950 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-stone-800">
              {labels.onboarding.pinLabel}
            </span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="1234"
              className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-base tracking-[0.3em] text-stone-950 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <span className="text-sm font-semibold text-stone-800">
            {labels.onboarding.presetLabel}
          </span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {PRESET_OPTIONS.map((opt) => {
              const selected = presetType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPresetType(opt.value)}
                  className={`cursor-pointer rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-all active:scale-[0.985] ${
                    selected
                      ? "border-emerald-700 bg-emerald-50 text-emerald-950 ring-1 ring-emerald-700"
                      : "border-stone-200 bg-[#F7F6F2] text-stone-700 hover:border-stone-300 hover:bg-stone-100"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-stone-800">
              {labels.onboarding.languageLabel}
            </span>
            <select
              value={defaultLanguage}
              onChange={(e) => setDefaultLanguage(LocaleCodeSchema.parse(e.target.value))}
              className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-900 focus:border-emerald-700 focus:outline-none"
            >
              {SUPPORTED_LOCALES.map((loc) => (
                <option key={loc.code} value={loc.code}>
                  {loc.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-stone-800">
              {labels.onboarding.openingCashLabel}
            </span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={openingCashRupees}
              onChange={(e) => setOpeningCashRupees(e.target.value)}
              className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-base font-bold text-stone-950 focus:border-emerald-700 focus:outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-stone-800">
              {labels.onboarding.gstModeLabel}
            </span>
            <select
              value={gstMode}
              onChange={(e) => setGstMode(GstModeSchema.parse(e.target.value))}
              className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-900 focus:border-emerald-700 focus:outline-none"
            >
              {GstModeSchema.options.map((mode) => (
                <option key={mode} value={mode}>
                  {GST_MODE_LABELS[mode]}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-stone-800">
              {labels.onboarding.upiVpaLabel}
            </span>
            <input
              type="text"
              maxLength={120}
              value={upiVpa}
              onChange={(e) => setUpiVpa(e.target.value)}
              placeholder={labels.onboarding.upiVpaPlaceholder}
              className="min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-sm text-stone-950 focus:border-emerald-700 focus:outline-none"
            />
          </label>
        </div>

        {gstMode !== "unregistered" ? (
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-stone-800">
              {labels.onboarding.gstinLabel}
            </span>
            <input
              type="text"
              maxLength={20}
              value={gstin}
              onChange={(e) => setGstin(e.target.value)}
              placeholder="27ABCDE1234F1Z5"
              className="vk-mono-num min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-base uppercase text-stone-950 focus:border-emerald-700 focus:outline-none"
            />
          </label>
        ) : null}

        <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border border-stone-200 bg-[#F7F6F2] px-3.5 py-2.5 transition-colors hover:bg-stone-100">
          <input
            type="checkbox"
            checked={seedDemoData}
            onChange={(e) => setSeedDemoData(e.target.checked)}
            className="h-5 w-5 rounded border-stone-300 accent-emerald-700"
          />
          <span className="text-sm font-semibold text-stone-800">
            {labels.onboarding.seedDemoLabel}
          </span>
        </label>

        <div className="flex items-center gap-2 text-xs text-stone-500">
          <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <span>{labels.onboarding.idempotentHint}</span>
        </div>

        <Button
          type="submit"
          disabled={isSubmitting}
          className="min-h-[48px] w-full text-base"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {isSubmitting ? labels.onboarding.submitting : labels.onboarding.submitButton}
        </Button>
      </form>

      <div className="border-t border-stone-200 pt-3">
        <Button
          type="button"
          variant="outline"
          onClick={onContinueSandbox}
          className="min-h-[44px] w-full text-sm"
        >
          {labels.auth.continueSandbox}
        </Button>
      </div>
    </div>
  );
}
