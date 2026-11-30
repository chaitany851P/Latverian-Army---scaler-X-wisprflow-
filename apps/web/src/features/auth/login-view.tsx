"use client";

import type { AuthLoginResponse } from "@voicekhata/shared";
import { Languages, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { useWorkspace } from "../shell/workspace-provider";
import { AuthGate } from "./auth-gate";

export function LoginView() {
  const router = useRouter();
  const { isHydrated, activeShop, locale, setLocale, handleAuthSuccess } = useWorkspace();
  const ent = getEnterpriseLabels(locale);

  useEffect(() => {
    if (isHydrated && activeShop) {
      router.replace("/counter");
    }
  }, [activeShop, isHydrated, router]);

  if (isHydrated && activeShop) {
    return <div className="min-h-screen bg-[#F7F6F2]" />;
  }

  const onAuthenticated = async (res: AuthLoginResponse) => {
    await handleAuthSuccess(res);
    router.push("/counter");
  };

  return (
    <div className="min-h-screen bg-[#F7F6F2] px-4 py-8 text-stone-900">
      <div className="mx-auto flex max-w-md items-center justify-between pb-6">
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
            onChange={(e) => setLocale(e.target.value as AppLocale)}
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

      <div className="mx-auto max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xs sm:p-8">
        <AuthGate locale={locale} onAuthenticated={onAuthenticated} />
      </div>
    </div>
  );
}
