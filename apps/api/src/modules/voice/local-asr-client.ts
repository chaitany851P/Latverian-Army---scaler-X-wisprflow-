import { VoiceAsrError, type SarvamTranscribeInput } from "./sarvam-client.js";

export interface LocalAsrResult {
  transcript: string;
  languageCode: string;
  provider: "local-faster-whisper";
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

  const baseUrl = (input.baseUrl ?? process.env["LOCAL_ASR_URL"] ?? "http://127.0.0.1:8001").replace(/\/+$/, "");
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
      signal: AbortSignal.timeout(15_000)
    });
  } catch {
    throw new VoiceAsrError(
      "ASR_UNCONFIGURED",
      `Local Whisper sidecar unreachable at ${baseUrl}; start services/local-voice or use Web Speech / text input.`,
      503
    );
  }

  if (!response.ok) {
    throw new VoiceAsrError(
      "ASR_UPSTREAM",
      `Local Whisper ASR returned HTTP ${response.status}`,
      502
    );
  }

  const data = (await response.json()) as { transcript?: string; language_code?: string };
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
    provider: "local-faster-whisper"
  };
}
