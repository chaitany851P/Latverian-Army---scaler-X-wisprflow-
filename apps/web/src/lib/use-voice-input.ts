"use client";

import { VoiceAvailabilitySchema, VoiceTranscriptionSchema } from "@voicekhata/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { getAuthSession } from "./api-client";
import { getSpeechRecognitionConstructor } from "./speech";
import type { LocaleConfig } from "../messages/translations";

const API = process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000";
const LIMIT_SECONDS = 25;
type Mode = "browser" | "hindi-hinglish" | "auto";
type Phase = "ready" | "starting" | "recording" | "transcribing";
type Source = "Whisper" | "Sarvam" | "Browser";

interface Capture {
  controller: AbortController;
  stop?: () => void;
  release?: () => void;
}

interface VoiceInputOptions {
  demo?: boolean;
  hindiUI?: boolean;
  config: LocaleConfig;
  context: string;
  onText: (text: string, review: boolean) => void;
}

export function useVoiceInput({ config, context, onText, demo = false, hindiUI }: VoiceInputOptions) {
  const hindi = hindiUI ?? config.code === "hi";
  const [available, setAvailable] = useState(false);
  const [browser, setBrowser] = useState(false);
  const [preferred, setPreferred] = useState<Mode | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [notice, setNotice] = useState("");
  const [interim, setInterim] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const current = useRef<Capture | null>(null);
  const localDemo = demo && process.env.NODE_ENV === "development" && typeof window !== "undefined" && ["http://localhost:3000", "http://127.0.0.1:3000"].includes(window.location.origin);
  const local = available && (!demo || localDemo) && (hindi || config.code === "en");
  const fallback: Mode = browser ? "browser" : "auto";
  const mode = preferred ?? (local && config.code === "hi" ? "hindi-hinglish" : localDemo && local ? "auto" : fallback);

  const cancel = useCallback(() => {
    const capture = current.current;
    current.current = null;
    capture?.controller.abort();
    capture?.release?.();
    setInterim("");
    setLevel(0);
    setSeconds(0);
    setPhase("ready");
  }, []);

  useEffect(() => {
    const canRecord = typeof MediaRecorder !== "undefined";
    setBrowser(Boolean(getSpeechRecognitionConstructor()));
    setPreferred(null);
    if (!canRecord || !["hi", "en"].includes(config.code)) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const res = await fetch(`${API}/api/v1/voice/availability`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3500)])
        });
        const status = res.ok && VoiceAvailabilitySchema.parse(await res.json()).hindiHinglish;
        if (!controller.signal.aborted && !current.current) setAvailable(status);
      } catch {
        if (!controller.signal.aborted && !current.current) setAvailable(false);
      }
    };
    void check();
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    return () => {
      controller.abort();
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
    };
  }, [config.code]);

  useEffect(() => {
    setSource(null);
    setNotice("");
    return cancel;
  }, [context, config.code, cancel]);

  const fail = (capture: Capture, message: string) => {
    if (capture !== current.current) return;
    cancel();
    setNotice(message);
  };
  const unclear = hindi ? "आवाज़ साफ़ नहीं थी। फिर बोलें या टाइप करें।" : "No clear speech. Try again or type the order.";
  const finish = (capture: Capture, text: string, engine: Source, review = false) => {
    if (capture !== current.current) return;
    if (!text.trim()) return fail(capture, unclear);
    cancel();
    setSource(engine);
    onText(text.trim(), review);
  };
  const begin = () => {
    const capture: Capture = { controller: new AbortController() };
    current.current = capture;
    setSource(null);
    setNotice("");
    return capture;
  };

  async function transcribe(capture: Capture, file: Blob, uploaded = false) {
    if (capture !== current.current) return;
    if (file.size < 256) return fail(capture, unclear);
    if (file.size > 15 * 1024 * 1024) {
      return fail(capture, hindi ? "15 MB से छोटी रिकॉर्डिंग चुनें।" : "Choose a recording under 15 MB.");
    }
    setPhase("transcribing");
    const data = new FormData();
    data.append("mode", mode);
    data.append("languageCode", mode === "hindi-hinglish" ? "hi-IN" : config.speechLang);

    const token = demo ? undefined : getAuthSession()?.token;
    try {
      if (uploaded && !file.type.startsWith("audio/")) {
        const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
        const type = header.startsWith("fLaC") ? "audio/flac"
          : header.startsWith("RIFF") && header.endsWith("WAVE") ? "audio/wav"
          : header.startsWith("OggS") ? "audio/ogg"
          : header.startsWith("ID3") ? "audio/mpeg"
          : null;
        if (!type) return fail(capture, hindi ? "WAV, FLAC, OGG या MP3 फ़ाइल चुनें।" : "Choose a WAV, FLAC, OGG or MP3 recording.");
        file = file.slice(0, file.size, type);
      }
      // Send a self-contained clip even when the browser selected a disk-backed file.
      const clip = uploaded ? new Blob([await file.arrayBuffer()], { type: file.type }) : file;
      data.append("audio", clip, "counter.audio");
      const res = await fetch(`${API}/api/v1/voice/${demo ? "demo" : "transcribe"}`, {
        method: "POST", body: data, signal: AbortSignal.any([capture.controller.signal, AbortSignal.timeout(35000)]),
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {})
      });
      if (res.status === 400) return fail(capture, unclear);
      if (!res.ok) throw new Error("ASR unavailable");
      const recognized = VoiceTranscriptionSchema.parse(await res.json());
      finish(capture, recognized.transcript, recognized.provider === "sarvam" ? "Sarvam" : "Whisper",
        uploaded || recognized.needsReview);
    } catch {
      fail(capture, hindi ? "आवाज़ को टेक्स्ट में नहीं बदल सके। फिर कोशिश करें या टाइप करें।"
        : "Couldn’t transcribe this recording. Try again or type instead.");
    }
  }

  const permissionError = hindi
    ? "ब्राउज़र में साइट सेटिंग्स खोलें, माइक्रोफ़ोन की अनुमति दें और फिर कोशिश करें।"
    : "Open site settings beside the address bar, allow microphone access, then try again.";
  async function toggle() {
    if (current.current) {
      current.current.stop?.();
      return;
    }
    const capture = begin();
    setPhase("starting");
    const startTimer = () => {
      setPhase("recording");
      const start = Date.now();
      const tick = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 250);
      const limit = window.setTimeout(() => capture.stop?.(), LIMIT_SECONDS * 1000);
      return () => { window.clearInterval(tick); window.clearTimeout(limit); };
    };
    try {
      const Speech = getSpeechRecognitionConstructor();
      if (mode === "browser" && Speech) {
        const recognition = new Speech();
        recognition.lang = config.speechLang;
        recognition.interimResults = true;
        recognition.continuous = false;
        let final = "";
        const clearTimer = startTimer();
        capture.stop = () => recognition.stop();
        capture.release = () => {
          clearTimer();
          recognition.onend = recognition.onresult = recognition.onerror = null;
          recognition.stop();
        };
        recognition.onresult = event => {
          const results = Array.from(event.results);
          const join = (rows: typeof results) => rows.map(r => r[0].transcript.trim()).join(" ");
          final = join(results.filter(row => row.isFinal));
          setInterim(join(results));
        };
        recognition.onend = () => finish(capture, final, "Browser");
        recognition.onerror = ({ error }) => fail(capture,
          error === "not-allowed" || error === "service-not-allowed" ? permissionError :
          error === "network" ? (hindi ? "ब्राउज़र की आवाज़ सेवा उपलब्ध नहीं है।" : "Browser speech is offline. Check your connection or try Chrome.") : unclear);
        recognition.start();
        return;
      }

      if (demo && !localDemo) {
        return fail(capture, hindi ? "माइक के लिए Chrome या Edge में खोलें।" : "Open the demo in Chrome or Edge to use voice input.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true }
      });
      const releaseTracks = () => stream.getTracks().forEach(track => track.stop());
      if (capture.controller.signal.aborted) return releaseTracks();
      capture.release = releaseTracks;
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      let audio: AudioContext | undefined;
      let meter: number | undefined;
      const cleanupMeter = () => {
        window.clearInterval(meter);
        if (audio && audio.state !== "closed") void audio.close();
        audio = undefined;
      };
      try {
        audio = new AudioContext();
        const analyser = audio.createAnalyser();
        audio.createMediaStreamSource(stream).connect(analyser);
        analyser.fftSize = 512;
        const samples = new Float32Array(analyser.fftSize);
        meter = window.setInterval(() => {
          analyser.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((v, x) => v + x * x, 0) / samples.length);
          setLevel(Math.min(1, rms * 9));
        }, 85);
      } catch {
        cleanupMeter(); // Recording still works without a visual meter.
      }
      const start = Date.now();
      const clearTimer = startTimer();
      const release = () => { clearTimer(); cleanupMeter(); releaseTracks(); };
      capture.stop = () => {
        if (recorder.state !== "inactive") recorder.stop();
      };
      capture.release = () => {
        recorder.onstop = recorder.onerror = recorder.ondataavailable = null;
        capture.stop?.();
        release();
      };
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => fail(capture, unclear);
      recorder.onstop = () => {
        release();
        if (Date.now() - start < 500) return fail(capture, unclear);
        void transcribe(capture, new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
      };
      recorder.start();
    } catch {
      fail(capture, permissionError);
    }
  }

  return {
    phase, mode, local, fallback, source, interim, notice, level, seconds, cancel, toggle,
    selectMode(next: Mode) { setPreferred(next); setNotice(""); setSource(null); },
    clearFeedback() { setNotice(""); setSource(null); },
    upload(file: File) {
      if (!current.current && mode === "hindi-hinglish") void transcribe(begin(), file, true);
    }
  };
}
