export interface SarvamTranscribeInput {
  audioBase64: string;
  mimeType?: string;
  languageCode?: string;
  durationMs?: number;
  apiKey?: string;
}

export interface SarvamTranscribeResult {
  transcript: string;
  languageCode: string;
  provider: "sarvam";
}

export class VoiceAsrError extends Error {
  constructor(
    public readonly code: "AUDIO_TOO_SHORT" | "ASR_UNCONFIGURED" | "ASR_EMPTY" | "ASR_UPSTREAM",
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = "VoiceAsrError";
  }
}

const MIN_AUDIO_DURATION_MS = 500;
const MIN_AUDIO_BYTES = 256;

const MIME_TO_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a"
};

/**
 * Transcribes code-mixed Indian shop speech using Sarvam Saaras ASR.
 * Rejects ultra-short noise clips (<0.5s) before hitting upstream billing.
 */
export async function transcribeAudioWithSarvam(
  input: SarvamTranscribeInput
): Promise<SarvamTranscribeResult> {
  if (input.durationMs !== undefined && input.durationMs < MIN_AUDIO_DURATION_MS) {
    throw new VoiceAsrError(
      "AUDIO_TOO_SHORT",
      "Audio clip under 0.5s; tap mic briefly and speak clearly.",
      400
    );
  }

  const rawBase64 = input.audioBase64.replace(/^data:[^;]+;base64,/, "").trim();
  const audioBuffer = Buffer.from(rawBase64, "base64");
  if (audioBuffer.byteLength < MIN_AUDIO_BYTES) {
    throw new VoiceAsrError(
      "AUDIO_TOO_SHORT",
      "Audio buffer too short; capture at least 0.5s of speech.",
      400
    );
  }

  const apiKey = input.apiKey ?? process.env["SARVAM_API_KEY"];
  if (!apiKey) {
    throw new VoiceAsrError(
      "ASR_UNCONFIGURED",
      "SARVAM_API_KEY is not configured; use browser SpeechRecognition, Wispr Flow, or text input.",
      503
    );
  }

  const normalizedMime = (input.mimeType ?? "audio/webm").split(";")[0]?.trim() ?? "audio/webm";
  const ext = MIME_TO_EXT[normalizedMime] ?? "webm";
  const formData = new FormData();
  const blob = new Blob([audioBuffer], { type: normalizedMime });
  formData.append("file", blob, `speech.${ext}`);
  formData.append("model", "saaras:v2.5");
  if (input.languageCode && input.languageCode !== "unknown") {
    formData.append("language_code", input.languageCode);
  }

  const response = await fetch("https://api.sarvam.ai/speech-to-text", {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey
    },
    body: formData,
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) {
    throw new VoiceAsrError(
      "ASR_UPSTREAM",
      `Sarvam ASR returned HTTP ${response.status}`,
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
    provider: "sarvam"
  };
}
