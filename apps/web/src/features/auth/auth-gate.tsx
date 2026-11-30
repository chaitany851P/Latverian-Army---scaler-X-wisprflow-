"use client";

import type { AuthLoginResponse } from "@voicekhata/shared";
import { KeyRound, Mail, Phone, ShieldCheck, Store } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { ApiError, loginWithEmail, loginWithPin } from "../../lib/api-client";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getFeatureLabels } from "../../messages/feature-translations";
import type { AppLocale } from "../../messages/translations";

interface AuthGateProps {
  locale: AppLocale;
  onAuthenticated: (response: AuthLoginResponse) => void | Promise<void>;
  onOpenOnboarding?: () => void;
  onContinueSandbox?: () => void;
}

export function AuthGate({
  locale,
  onAuthenticated,
  onOpenOnboarding
}: AuthGateProps) {
  const labels = getFeatureLabels(locale);
  const ent = getEnterpriseLabels(locale);
  const [tab, setTab] = useState<"email" | "phone">("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [pin, setPin] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      if (tab === "email") {
        if (!email.trim() || !password) {
          setErrorMsg("Enter email and password.");
          setIsSubmitting(false);
          return;
        }
        const response = await loginWithEmail({ email: email.trim(), password });
        await onAuthenticated(response);
      } else {
        const trimmedPhone = ownerPhone.trim();
        const trimmedPin = pin.trim();
        if (trimmedPhone.length < 8 || trimmedPhone.length > 20) {
          setErrorMsg("Enter a valid shop phone number (8–20 digits).");
          setIsSubmitting(false);
          return;
        }
        if (!/^\d{4,6}$/.test(trimmedPin)) {
          setErrorMsg("PIN must be 4 to 6 digits.");
          setIsSubmitting(false);
          return;
        }
        const response = await loginWithPin({ ownerPhone: trimmedPhone, pin: trimmedPin });
        await onAuthenticated(response);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Unable to reach M.U.N.I.M.J.I. API. Check that backend is running.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-stone-200 pb-4">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-800">
          <Store className="h-3.5 w-3.5" aria-hidden="true" />
          {ent.brandName}
        </div>
        <h2 className="mt-2.5 text-xl font-extrabold tracking-tight text-stone-950">
          {ent.auth.loginTitle}
        </h2>
        <p className="mt-1 text-sm text-stone-600">{ent.auth.loginSubtitle}</p>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-xl border border-stone-200 bg-stone-100/70 p-1">
        <button
          type="button"
          onClick={() => {
            setTab("email");
            setErrorMsg(null);
          }}
          className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
            tab === "email" ? "bg-white text-stone-950 shadow-xs" : "text-stone-600 hover:text-stone-900"
          }`}
        >
          {ent.auth.emailTab}
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("phone");
            setErrorMsg(null);
          }}
          className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
            tab === "phone" ? "bg-white text-stone-950 shadow-xs" : "text-stone-600 hover:text-stone-900"
          }`}
        >
          {ent.auth.phoneTab}
        </button>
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
        {tab === "email" ? (
          <>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-stone-600">
                <Mail className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                {ent.auth.emailLabel}
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@myshop.com"
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm font-medium text-stone-950 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-stone-600">
                <KeyRound className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                {ent.auth.passwordLabel}
              </label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm font-medium text-stone-950 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-stone-600">
                <Phone className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                {labels.auth.phoneLabel}
              </label>
              <input
                type="tel"
                inputMode="tel"
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder={labels.auth.phonePlaceholder}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm font-medium text-stone-950 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-stone-600">
                <KeyRound className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                {labels.auth.pinLabel}
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder={labels.auth.pinPlaceholder}
                className="vk-mono-num mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm font-semibold text-stone-950 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>
          </>
        )}

        <Button
          type="submit"
          disabled={isSubmitting}
          className="min-h-[48px] w-full text-sm font-bold"
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          {isSubmitting ? labels.auth.loggingIn : ent.auth.signInBtn}
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 pt-4 text-sm">
        <span className="text-stone-600">{ent.auth.noAccountPrompt}</span>
        {onOpenOnboarding ? (
          <button
            type="button"
            onClick={onOpenOnboarding}
            className="font-bold text-emerald-700 hover:text-emerald-800"
          >
            {ent.nav.signup}
          </button>
        ) : (
          <Link href="/signup" className="font-bold text-emerald-700 hover:text-emerald-800">
            {ent.nav.signup}
          </Link>
        )}
      </div>
    </div>
  );
}
