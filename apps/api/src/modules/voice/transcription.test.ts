import multipart from "@fastify/multipart";
import { VoiceTranscriptionSchema } from "@voicekhata/shared";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerVoiceRoutes, type VoiceRoutesDeps } from "./voice.routes.js";
import { VoiceAsrError } from "./sarvam-client.js";

async function service(deps: Partial<VoiceRoutesDeps>) {
  const app = Fastify();
  await app.register(multipart);
  await registerVoiceRoutes(app, { dbHandle: null, geminiClient: null, ...deps });
  return app;
}

function upload(mode = "hindi-hinglish", type = "audio/webm") {
  const payload = [
    "--test", 'Content-Disposition: form-data; name="mode"', "", mode,
    "--test", 'Content-Disposition: form-data; name="languageCode"', "", "en-IN",
    "--test", 'Content-Disposition: form-data; name="audio"; filename="sample.webm"',
    `Content-Type: ${type}`, "", "x".repeat(300), "--test--", ""
  ].join("\r\n");
  return { method: "POST" as const, url: "/api/v1/voice/transcribe", payload,
    headers: { "content-type": "multipart/form-data; boundary=test" } };
}

describe("Hindi and Hinglish recognizer routing", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("restricts the laptop demo to loopback and never calls cloud transcription", async () => {
    const sarvamTranscriber = vi.fn();
    const app = await service({
      sarvamTranscriber,
      localAsrTranscriber: async () => ({
        transcript: "two kilos rice", provider: "local-faster-whisper", languageCode: "en"
      })
    });
    const clip = upload();
    const request = {
      ...clip, url: "/api/v1/voice/demo", remoteAddress: "127.0.0.1",
      headers: { ...clip.headers, origin: "http://localhost:3000" }
    };
    try {
      expect((await app.inject({ ...request, remoteAddress: "192.0.2.1" })).statusCode).toBe(403);
      expect((await app.inject({ ...request, headers: clip.headers })).statusCode).toBe(403);
      expect((await app.inject(request)).json().transcript).toBe("two kilos rice");
      expect(sarvamTranscriber).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("reports the local profile and returns the original speech for review without parsing", async () => {
    vi.stubEnv("VOICE_ASR_PROVIDER", "auto");
    const geminiExtractor = vi.fn();
    const app = await service({
      hindiProfileAvailable: async () => true,
      localAsrTranscriber: async input => {
        expect(input.languageCode).toBe("hi-IN");
        expect(Buffer.from(input.audioBase64, "base64").length).toBe(300);
        return { transcript: "दो किलो आटा और milk", provider: "local-faster-whisper", languageCode: "hi",
          profile: "hindi-hinglish", needsReview: true };
      },
      geminiExtractor
    });
    try {
      const ready = await app.inject({ method: "GET", url: "/api/v1/voice/availability" });
      expect(ready.json()).toEqual({ hindiHinglish: true });
      const res = await app.inject(upload());
      expect(res.statusCode).toBe(200);
      expect(VoiceTranscriptionSchema.parse(res.json())).toMatchObject({
        transcript: "दो किलो आटा और milk", needsReview: true, profile: "hindi-hinglish"
      });
      expect(geminiExtractor).not.toHaveBeenCalled();
      expect(res.headers["cache-control"]).toBe("no-store");
    } finally {
      await app.close();
    }
  });

  it("does not send local-only speech to a fallback provider or mislabel a stock model", async () => {
    vi.stubEnv("VOICE_ASR_PROVIDER", "auto");
    const sarvamTranscriber = vi.fn();
    const app = await service({
      localAsrTranscriber: async () => ({
        provider: "local-faster-whisper", languageCode: "hi", transcript: "दूध", profile: "multilingual"
      }),
      sarvamTranscriber
    });
    try {
      expect((await app.inject(upload())).statusCode).toBe(503);
      vi.stubEnv("VOICE_ASR_PROVIDER", "sarvam");
      expect((await app.inject(upload())).statusCode).toBe(503);
      expect(sarvamTranscriber).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("handles invalid uploads, unavailable models and silence without cloud retries", async () => {
    vi.stubEnv("VOICE_ASR_PROVIDER", "auto");
    const sarvamTranscriber = vi.fn();
    const app = await service({
      localAsrTranscriber: async input => {
        if (input.languageCode === "hi-IN") throw new VoiceAsrError("ASR_UNCONFIGURED", "Unavailable", 503);
        throw new VoiceAsrError("ASR_EMPTY", "Silence", 400);
      },
      sarvamTranscriber
    });
    try {
      expect((await app.inject(upload())).statusCode).toBe(503);
      expect((await app.inject(upload("invalid"))).statusCode).toBe(400);
      expect((await app.inject(upload("auto", "text/plain"))).statusCode).toBe(400);
      expect((await app.inject(upload("auto"))).json().code).toBe("ASR_EMPTY");
      expect(sarvamTranscriber).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
