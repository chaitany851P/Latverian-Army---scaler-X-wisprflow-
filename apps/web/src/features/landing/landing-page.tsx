"use client";

import { useVoiceInput } from "../../lib/use-voice-input";
import { ArrowRight, Mic, Square, RotateCcw, Store } from "lucide-react";
import { Kirana } from "./kirana";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatPaiseAsRupees, parseSandboxUtterance } from "@voicekhata/shared";
import { buttonVariants } from "../../components/ui/button";
import { getEnterpriseLabels } from "../../messages/enterprise-labels";
import { getLocaleConfig, SUPPORTED_LOCALES, type AppLocale } from "../../messages/translations";
import { useWorkspace } from "../shell/workspace-provider";

const samples = [
  ["हिन्दी", "दो किलो चावल और आधा किलो चीनी"],
  ["Hinglish", "डेढ़ kilo atta aur 500 gram sugar"],
  ["English", "2 kg rice and 1 kg sugar"]
] as const;

function OrderPad({ hi }: { hi: boolean }) {
  const { isHydrated } = useWorkspace();
  const [sample, setSample] = useState(0);
  const [order, setOrder] = useState<string>(samples[0][1]);
  const voice = useVoiceInput({
    config: getLocaleConfig(sample === 2 ? "en" : "hi"),
    context: "sample-" + sample,
    demo: true,
    hindiUI: hi,
    onText: setOrder
  });
  const recording = voice.phase === "recording";
  const busy = voice.phase !== "ready";
  const preview = parseSandboxUtterance(order, "kirana");
  const valid = preview.draft.intent === "SALE" && !preview.draft.ambiguousFields.length && preview.draft.items.length > 0;
  const reset = (index: number) => {
    voice.cancel();
    voice.clearFeedback();
    setSample(index);
    setOrder(samples[index]?.[1] ?? "");
  };
  return (
    <section aria-label={hi ? "नमूना बिल" : "Sample bill"} id="demo" className="order-pad scroll-mt-6">
      <fieldset className="min-w-0 px-5 py-6 sm:p-9" disabled={!isHydrated}>
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <label htmlFor="try-order" className="text-lg font-bold">{hi ? "ऑर्डर लिखकर देखें" : "Try an order"}</label>
          <button type="button" onClick={() => reset(sample)} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-emerald-900">
            <RotateCcw className="size-4" aria-hidden="true" />{hi ? "फिर से शुरू करें" : "Reset"}
          </button>
        </div>
        <div className="mb-5 flex flex-wrap gap-5 border-b border-stone-300">
          {samples.map(([name], i) => <button type="button" key={name} onClick={() => reset(i)}
            aria-pressed={sample === i}
            className="min-h-11 cursor-pointer border-b-2 border-transparent text-sm font-semibold text-stone-600 aria-pressed:border-emerald-800 aria-pressed:text-emerald-900">{name}</button>)}
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy && !recording} aria-pressed={recording}
            onClick={() => void voice.toggle()}
            className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-[#103f35] px-5 font-bold text-white hover:bg-emerald-800 disabled:opacity-70 aria-pressed:bg-red-700">
            {recording ? <Square className="size-4" fill="currentColor" /> : <Mic className="size-5" />}
            {recording ? (hi ? "रोकें" : "Stop") + " · " + voice.seconds + "s"
              : voice.phase === "transcribing" ? (hi ? "लिख रहे हैं…" : "Transcribing…")
              : voice.phase === "starting" ? (hi ? "माइक खोलें…" : "Allow microphone…")
              : hi ? "ऑर्डर बोलें" : "Speak order"}
          </button>
          {recording && voice.mode !== "browser" && (
            <meter aria-label={hi ? "माइक की आवाज़" : "Microphone level"} min={0} max={1}
              value={voice.level} className="h-5 w-16 flex-1 accent-emerald-800" />
          )}
          {busy ? <button type="button" className="min-h-11 cursor-pointer font-semibold" onClick={voice.cancel}>{hi ? "रद्द करें" : "Cancel"}</button>
            : <span className="text-sm font-medium">{voice.mode === "browser" ? (hi ? "ब्राउज़र माइक" : "Browser speech") : hi ? "लोकल माइक" : "Local speech"}</span>}
        </div>
        {voice.notice && <p role="alert" className="mb-3 rounded-lg bg-white p-3 text-sm font-semibold text-red-800">{voice.notice}</p>}
        {voice.interim && <p className="mb-3">{voice.interim}</p>}
        <textarea id="try-order" readOnly={busy} rows={2} value={order} onChange={e => setOrder(e.target.value)}
          className="block w-full resize-y rounded-md border border-stone-300 bg-white p-4 text-xl leading-relaxed text-stone-950"
          aria-describedby="sample-note" />
        <p id="sample-note" className="mt-3 text-sm leading-6 text-stone-600">
          {hi ? "मात्रा बदलकर कुल देखें। यह बिल सेव नहीं होगा।" : "Change a quantity to update the total. This sample won’t be saved."}
        </p>
      </fieldset>
      <div aria-live="polite" aria-atomic="true" className="paper-bill">
        <div className="flex justify-between gap-3 border-b border-stone-800 pb-4">
          <strong>{hi ? "नमूना बिल" : "Sample receipt"}</strong>
          <span className="text-sm text-stone-600">{hi ? "किराना" : "Kirana"}</span>
        </div>
        {valid ? preview.draft.items.map((item, i) => (
          <div key={i} className="flex justify-between gap-3 border-b border-dashed border-stone-300 py-4">
            <div><p className="font-semibold">{item.canonicalName.replace(/ \(Loose\)$/, "")}</p>
              <p className="mt-1 text-sm text-stone-600">{item.quantityBase / (item.baseMultiplier || 1)} {item.unitLabel} × ₹{formatPaiseAsRupees(item.unitPricePaise)}</p>
            </div>
            <span className="vk-mono-num">₹{formatPaiseAsRupees(item.lineTotalPaise)}</span>
          </div>
        )) : <p className="py-6 text-sm">{hi ? "चावल, चीनी या आटा और मात्रा लिखें।" : "Enter rice, sugar or atta with a quantity."}</p>}
        <div className="mt-auto flex items-center justify-between gap-2 pt-5 font-bold">
          {hi ? "कुल" : "Total"}<span className="vk-mono-num text-2xl">{valid ? "₹" + formatPaiseAsRupees(preview.subtotalPaise) : "—"}</span>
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
    <div className="storefront min-h-screen bg-[#fffaf0] text-[#172d29]">
      {/* Public Top Navigation */}
      <header className="border-b border-[#103f35]/15">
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

      <main className="mx-auto max-w-6xl px-4 pb-12 sm:px-6">
        <section className="grid items-center gap-6 py-8 sm:py-12 md:grid-cols-2 lg:gap-14">
          <div>
            <h1 className="max-w-[12ch] text-balance text-[clamp(2.7rem,5vw,4.6rem)] font-extrabold leading-[1.06] tracking-[-.055em] text-[#103f35]">{labels.landing.heroTitle}</h1>
            <p className="mt-5 max-w-md text-lg leading-relaxed text-stone-700">{labels.landing.heroSubtitle}</p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
              <Link href="/signup" className="inline-flex min-h-13 items-center gap-4 rounded-xl bg-[#103f35] px-6 font-bold text-white hover:bg-emerald-800">
                {labels.landing.primaryCta}<ArrowRight className="size-5" aria-hidden="true" />
              </Link>
              <a href="#demo" className="inline-flex items-center gap-2 py-3 font-bold underline decoration-emerald-700 underline-offset-4"><Mic className="size-5" aria-hidden="true" />{locale === "hi" ? "बोलकर देखें" : "Try voice billing"}</a>
            </div>
          </div>
          <div className="mx-auto w-full max-w-sm md:max-w-none"><Kirana /></div>
        </section>
        <OrderPad hi={locale === "hi"} />
        <section className="mt-14 grid gap-8 border-t border-stone-300 pt-10 lg:grid-cols-[1fr_2fr]">
          <h2 className="max-w-sm font-extrabold tracking-tight text-4xl leading-tight">{labels.landing.featuresHeading}</h2>
          <div className="divide-y divide-stone-300">
            {labels.landing.features.map(feature => (
              <details key={feature.title} className="py-3">
                <summary className="cursor-pointer py-2 font-semibold">{feature.title}</summary>
                <p className="max-w-xl pb-3 leading-7 text-stone-700">{feature.desc}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
