"use client";

import { CheckCircle2, Loader2, Store, XCircle } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { verifyEmailToken } from "../../lib/api-client";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { useWorkspace } from "../shell/workspace-provider";

export function VerifyEmailView() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const { locale, activeShop } = useWorkspace();
  const ent = getEnterpriseLabels(locale);

  const [status, setStatus] = useState<"verifying" | "success" | "error">("verifying");

  useEffect(() => {
    if (!token || token.trim().length < 16) {
      setStatus("error");
      return;
    }
    let cancelled = false;
    void verifyEmailToken(token)
      .then(() => {
        if (!cancelled) setStatus("success");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F6F2] px-4 py-10 text-stone-900">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-xs">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-700 text-white">
          <Store className="h-6 w-6" aria-hidden="true" />
        </div>
        <p className="mt-3 text-sm font-extrabold tracking-tight text-stone-950">{ent.brandName}</p>
        <p className="mt-0.5 text-[11px] text-stone-500">{ent.brandTagline}</p>

        {status === "verifying" ? (
          <div className="mt-6 space-y-2">
            <Loader2 className="mx-auto h-7 w-7 animate-spin text-emerald-700" />
            <h1 className="text-lg font-bold text-stone-900">{ent.auth.verifyingEmail}</h1>
          </div>
        ) : status === "success" ? (
          <div className="mt-6 space-y-4">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" />
            <h1 className="text-xl font-extrabold text-stone-950">{ent.auth.verifySuccess}</h1>
            <Link href={activeShop ? "/counter" : "/login"} className="block">
              <Button type="button" className="min-h-[46px] w-full">
                {activeShop ? ent.auth.goToDashboard : ent.nav.login}
              </Button>
            </Link>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <XCircle className="mx-auto h-10 w-10 text-red-600" />
            <h1 className="text-lg font-bold text-red-900">{ent.auth.verifyFailed}</h1>
            <Link href="/login" className="block">
              <Button type="button" variant="outline" className="min-h-[46px] w-full">
                {ent.nav.login}
              </Button>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
