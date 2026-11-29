"use client";

import type { AuthLoginResponse } from "@voicekhata/shared";
import { KeyRound, Phone, ShieldCheck, Sparkles, Store } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, loginWithPin } from "../../lib/api-client";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";

interface AuthGateProps {
  locale: AppLocale;
  onAuthenticated: (response: AuthLoginResponse) => void | Promise<void>;
  onOpenOnboarding: () => void;
  onContinueSandbox: () => void;
}

export function AuthGate({
  locale,
  onAuthenticated,
  onOpenOnboarding,
  onContinueSandbox
}: AuthGateProps) {
  const labels = getFeatureLabels(locale);
  const [ownerPhone, setOwnerPhone] = useState("");
  const [pin, setPin] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedPhone = ownerPhone.trim();
    const trimmedPin = pin.trim();

    if (trimmedPhone.length < 8 || trimmedPhone.length > 20) {
      setErrorMsg("Enter a valid shop phone number (8–20 digits).");
      return;
    }
    if (!/^\d{4,6}$/.test(trimmedPin)) {
      setErrorMsg("PIN must be 4 to 6 digits.");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await loginWithPin({
        ownerPhone: trimmedPhone,
        pin: trimmedPin
      });
      await onAuthenticated(response);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Unable to reach VoiceKhata API. Use Local Sandbox to continue offline.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
          <Store className="h-3.5 w-3.5" aria-hidden="true" />
          VoiceKhata Live Shop
        </div>
        <h2 className="text-xl font-bold text-slate-900">{labels.auth.title}</h2>
        <p className="text-base text-slate-600">{labels.auth.subtitle}</p>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-base font-medium text-red-800"
        >
          {errorMsg}
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <label className="block space-y-1.5">
          <span className="flex items-center gap-1.5 text-base font-medium text-slate-800">
            <Phone className="h-4 w-4 text-slate-500" aria-hidden="true" />
            {labels.auth.phoneLabel}
          </span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            value={ownerPhone}
            onChange={(e) => setOwnerPhone(e.target.value)}
            placeholder={labels.auth.phonePlaceholder}
            className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="flex items-center gap-1.5 text-base font-medium text-slate-800">
            <KeyRound className="h-4 w-4 text-slate-500" aria-hidden="true" />
            {labels.auth.pinLabel}
          </span>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={6}
            required
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder={labels.auth.pinPlaceholder}
            className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base tracking-widest text-slate-900 focus:border-emerald-600 focus:outline-none tabular-nums"
          />
        </label>

        <Button
          type="submit"
          disabled={isSubmitting}
          className="min-h-[48px] w-full text-base"
        >
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          {isSubmitting ? labels.auth.loggingIn : labels.auth.loginButton}
        </Button>
      </form>

      <div className="space-y-2.5 border-t border-slate-200 pt-4">
        <Button
          type="button"
          variant="secondary"
          onClick={onOpenOnboarding}
          className="min-h-[48px] w-full text-base"
        >
          <Sparkles className="h-5 w-5 text-emerald-700" aria-hidden="true" />
          {labels.auth.setupNewStore}
        </Button>

        <Button
          type="button"
          variant="outline"
          onClick={onContinueSandbox}
          className="min-h-[48px] w-full text-base"
        >
          {labels.auth.continueSandbox}
        </Button>
        <p className="text-center text-sm text-slate-500">{labels.auth.sandboxHint}</p>
      </div>
    </div>
  );
}
