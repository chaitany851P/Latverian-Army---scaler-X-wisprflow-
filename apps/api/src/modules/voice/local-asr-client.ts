import { VoiceAsrError, type SarvamTranscribeInput } from "./sarvam-client.js";

export interface LocalAsrResult {
  transcript: string;
  languageCode: string;
  provider: "local-faster-whisper";
  profile?: "hindi-hinglish" | "multilingual";
  needsReview?: boolean;
}

function localUrl(baseUrl?: string) {
  return (baseUrl ?? process.env["LOCAL_ASR_URL"] ?? "http://127.0.0.1:8001").replace(/\/+$/, "");
}

export async function hasHindiProfile(): Promise<boolean> {
  if (process.env["VOICE_ASR_PROVIDER"]?.toLowerCase() === "sarvam") return false;
  try {
    const response = await fetch(`${localUrl()}/health`, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return false;
    const status = (await response.json()) as { status?: string; hindi_profile?: boolean };
    return status.status === "ok" && status.hindi_profile === true;
  } catch {
    return false;
  }
}

const MIME_TO_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a"
};

/**
 * Transcribes shop counter audio via local SYSTRAN/faster-whisper FastAPI sidecar.
 * Zero external cloud API keys required.
 */
export async function transcribeAudioWithLocalWhisper(
  input: Omit<SarvamTranscribeInput, "apiKey"> & { baseUrl?: string }
): Promise<LocalAsrResult> {
  if (input.durationMs !== undefined && input.durationMs < 500) {
    throw new VoiceAsrError(
      "AUDIO_TOO_SHORT",
      "Audio clip under 0.5s; tap mic briefly and speak clearly.",
      400
    );
  }

  const rawBase64 = input.audioBase64.replace(/^data:[^;]+;base64,/, "").trim();
  const audioBuffer = Buffer.from(rawBase64, "base64");
  if (audioBuffer.byteLength < 256) {
    throw new VoiceAsrError(
      "AUDIO_TOO_SHORT",
      "Audio buffer too short; capture at least 0.5s of speech.",
      400
    );
  }

  const baseUrl = localUrl(input.baseUrl);
  const normalizedMime = (input.mimeType ?? "audio/webm").split(";")[0]?.trim() ?? "audio/webm";
  const ext = MIME_TO_EXT[normalizedMime] ?? "webm";

  const formData = new FormData();
  const blob = new Blob([audioBuffer], { type: normalizedMime });
  formData.append("file", blob, `speech.${ext}`);
  if (input.languageCode && input.languageCode !== "unknown") {
    formData.append("language_code", input.languageCode);
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/transcribe`, {
      method: "POST",
      body: formData,
      signal: AbortSignal.timeout(30_000)
    });
  } catch {
    throw new VoiceAsrError(
      "ASR_UNCONFIGURED",
      "Local Whisper is unavailable. Start the voice service or type the order.",
      503
    );
  }

  if (!response.ok) {
    if (response.status === 400 || response.status === 413) {
      throw new VoiceAsrError("ASR_EMPTY", "Use a clear audio clip between 0.5 and 60 seconds.", response.status);
    }
    throw new VoiceAsrError(
      "ASR_UPSTREAM",
      `Local Whisper ASR returned HTTP ${response.status}`,
      502
    );
  }

  const data = (await response.json()) as {
    transcript?: string; language_code?: string; profile?: string; needs_review?: boolean;
  };
  const transcript = data.transcript?.trim() ?? "";
  if (!transcript) {
    throw new VoiceAsrError(
      "ASR_EMPTY",
      "Clear speech not detected in audio clip.",
      400
    );
  }

  return {
    transcript,
    languageCode: data.language_code ?? input.languageCode ?? "unknown",
    provider: "local-faster-whisper",
    ...(data.profile === "hindi-hinglish" || data.profile === "multilingual" ? { profile: data.profile } : {}),
    needsReview: data.needs_review === true
  };
}
