"use client";

import { AudioLines, FileAudio, LoaderCircle, X } from "lucide-react";
import type { useVoiceInput } from "../lib/use-voice-input";
import { getFeatureLabels } from "../messages/feature-translations";
import { getLocaleConfig, type AppLocale } from "../messages/translations";

type Input = ReturnType<typeof useVoiceInput>;

export function VoiceStrip({ input, locale, busy }: { input: Input; locale: AppLocale; busy: boolean }) {
  const hi = locale === "hi";
  const labels = getFeatureLabels(locale).counter;
  const lang = getLocaleConfig(locale).speechLang;
  const active = input.phase !== "ready";
  const recording = input.phase === "recording";
  const working = input.phase === "transcribing" || input.phase === "starting" || busy;
  const status = recording ? labels.listeningLive :
    input.phase === "starting" ? (hi ? "माइक चालू हो रहा है" : "Opening microphone") :
    input.phase === "transcribing" ? (hi ? "आवाज़ से लिख रहे हैं" : "Transcribing") :
    busy ? labels.parsingIntent : input.source ?? labels.voiceReady;
  const fallback = input.fallback === "browser" ? (hi ? "ब्राउज़र" : "Browser") : (hi ? "सर्वर" : "Server");
  const cancelLabel = hi ? "रद्द करें" : "Cancel";
  const uploadLabel = hi ? "ऑडियो चुनें" : "Import audio";
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-stone-200 bg-[#e4f4ec] px-4 py-2">
      <div className="flex items-center gap-2 text-sm font-semibold text-stone-800">
        {working ? (
          <LoaderCircle className="size-4 text-amber-700 motion-safe:animate-spin" aria-hidden="true" />
        ) : recording ? (
          <span className="size-2.5 rounded-full bg-red-600" aria-hidden="true" />
        ) : (
          <AudioLines className="size-5 text-emerald-700" aria-hidden="true" />
        )}
        <span role="status">{status}</span>
        {recording ? (
          <span className="text-sm font-bold tabular-nums text-red-800">
            0:{String(input.seconds).padStart(2, "0")}
          </span>
        ) : null}
      </div>
      {active ? (
        <div className="flex items-center gap-3">
          {recording && input.mode !== "browser" ? (
            <span className="flex h-7 items-center gap-0.5" aria-hidden="true">
              {[0.3, 0.55, 0.84, 0.5, 1, 0.72, 0.35, 0.64, 0.25].map(factor => (
                <span key={factor} className="w-[3px] rounded-full bg-emerald-700 motion-safe:transition-[height]"
                  style={{ height: 3 + input.level * 24 * factor }} />
              ))}
            </span>
          ) : null}
          <button type="button" onClick={input.cancel}
            className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-stone-700 hover:bg-stone-200 focus-visible:ring-2 focus-visible:ring-emerald-700">
            <X className="size-4" aria-hidden="true" /> {cancelLabel}
          </button>
        </div>
      ) : (
        <div className="flex min-w-0 max-w-full items-center gap-2">
          {input.mode === "hindi-hinglish" ? (
            <label title={uploadLabel} className="relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-emerald-800 hover:bg-emerald-100 focus-within:ring-2 focus-within:ring-emerald-700">
              <FileAudio className="size-5" aria-hidden="true" />
              <input type="file" aria-label={uploadLabel} accept="audio/*,.flac,.wav,.ogg,.mp3" disabled={busy}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                onChange={e => {
                  const file = e.currentTarget.files?.[0];
                  if (file) input.upload(file);
                  e.currentTarget.value = "";
                }} />
            </label>
          ) : null}
          {input.local || input.mode === "hindi-hinglish" ? (
            <select aria-label={hi ? "आवाज़ की पहचान" : "Speech recognizer"} disabled={busy}
              className="min-h-11 min-w-0 max-w-full cursor-pointer rounded-lg border border-emerald-200 bg-white px-2 text-xs font-bold text-emerald-900 focus-visible:ring-2 focus-visible:ring-emerald-700"
              value={input.mode}
              onChange={event => input.selectMode(event.target.value === "hindi-hinglish" ? "hindi-hinglish" : input.fallback)}>
              <option value="hindi-hinglish">{hi ? "हिन्दी + Hinglish" : "Hindi + Hinglish"} · Whisper</option>
              <option value={input.fallback}>{fallback} · {lang}</option>
            </select>
          ) : <span className="text-xs font-medium text-stone-600">{fallback} · {lang}</span>}
        </div>
      )}
    </div>
  );
}
