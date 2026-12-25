import {
  buildEnglishSummary,
  VoiceAvailabilitySchema,
  VoiceTranscriptionOptionsSchema,
  VoiceTranscriptionSchema,
  formatPaiseAsRupees,
  parseSandboxUtterance,
  STARTER_CUSTOMERS,
  STARTER_CATALOG,
  type SandboxParseResult,
  type SeedCustomer,
  type SeedSku,
  type StorePreset
} from "@voicekhata/shared";
import type { GoogleGenAI } from "@google/genai";
import type { DbHandle } from "@voicekhata/db";
import type { FastifyInstance } from "fastify";
import { getCatalogForPreset, SandboxParseRequestSchema, StorePresetSchema, VoiceParseRequestSchema } from "@voicekhata/shared";
import type { UnifiedAiService } from "../ai/ai-service.js";
import { retrieveShopVoiceCandidates } from "./candidate-retriever.js";
import { extractVoiceDraftWithGemini } from "./gemini-extractor.js";
import { hasHindiProfile, transcribeAudioWithLocalWhisper } from "./local-asr-client.js";
import { transcribeAudioWithSarvam, VoiceAsrError } from "./sarvam-client.js";
import { verifyActiveBearerToken } from "../../lib/auth.js";

export interface VoiceRoutesDeps {
  dbHandle: DbHandle | null;
  geminiClient: GoogleGenAI | null;
  aiService?: UnifiedAiService;
  geminiExtractor?: typeof extractVoiceDraftWithGemini;
  sarvamTranscriber?: typeof transcribeAudioWithSarvam;
  hindiProfileAvailable?: typeof hasHindiProfile;
  localAsrTranscriber?: typeof transcribeAudioWithLocalWhisper;
}

export async function registerVoiceRoutes(app: FastifyInstance, deps: VoiceRoutesDeps): Promise<void> {
  const runGemini = deps.geminiExtractor ?? extractVoiceDraftWithGemini;
  const runSarvam = deps.sarvamTranscriber ?? transcribeAudioWithSarvam;
  const runLocalAsr = deps.localAsrTranscriber ?? transcribeAudioWithLocalWhisper;
  const profileAvailable = deps.hindiProfileAvailable ?? hasHindiProfile;

  async function transcribe(input: Parameters<typeof runLocalAsr>[0], hindiOnly = false) {
    const provider = (process.env["VOICE_ASR_PROVIDER"] ?? "auto").toLowerCase();
    if (hindiOnly) {
      // A user explicitly selecting the local model never falls through to a cloud service.
      if (provider !== "sarvam") {
        const result = await runLocalAsr({ ...input, languageCode: "hi-IN" });
        if (result.profile === "hindi-hinglish") return result;
      }
      throw new VoiceAsrError("ASR_UNCONFIGURED", "The Hindi and Hinglish model is unavailable.", 503);
    }
    if (provider === "sarvam" || (deps.sarvamTranscriber && !deps.localAsrTranscriber)) {
      return runSarvam(input);
    }
    try {
      return await runLocalAsr(input);
    } catch (err) {
      if (provider === "local" || !(err instanceof VoiceAsrError) ||
          (err.code !== "ASR_UNCONFIGURED" && err.code !== "ASR_UPSTREAM")) throw err;
      return runSarvam(input);
    }
  }

  app.get("/api/v1/voice/availability", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return VoiceAvailabilitySchema.parse({ hindiHinglish: await profileAvailable() });
  });

  // The localhost demo can use the laptop's model without opening the shop API.
  // No tokens, catalog access, cloud fallback or transaction writes here.
  if (process.env["NODE_ENV"] !== "production") {
    app.post("/api/v1/voice/demo", async (request, reply) => {
      if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.raw.socket.remoteAddress ?? "") ||
          !["http://localhost:3000", "http://127.0.0.1:3000"].includes(request.headers.origin ?? "")) {
        return reply.status(403).send({ error: "Local demo only" });
      }
      if (!request.isMultipart()) return reply.status(400).send({ error: "Expected a recording" });
      const part = await request.file({ limits: { files: 1, fileSize: 2 * 1024 * 1024 } });
      if (!part?.mimetype.startsWith("audio/")) return reply.status(400).send({ error: "Expected audio" });
      const audio = await part.toBuffer();
      const language = part.fields["languageCode"];
      const languageCode = language && "value" in language && language.value === "en-IN" ? "en-IN" : "hi-IN";
      try {
        return VoiceTranscriptionSchema.parse(await runLocalAsr({
          audioBase64: audio.toString("base64"), mimeType: part.mimetype, languageCode
        }));
      } catch (error) {
        return reply.status(error instanceof VoiceAsrError ? error.statusCode : 502).send({ error: "Demo transcription failed" });
      }
    });
  }

  // Separate recognition from parsing so operators can review uncertain numbers
  // before any draft, customer lookup, or voice action is created.
  app.post("/api/v1/voice/transcribe", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!request.isMultipart()) return reply.status(400).send({ error: "Expected an audio upload" });
    if (deps.dbHandle) {
      const verified = await verifyActiveBearerToken(request.headers.authorization, deps.dbHandle);
      if ("errorCode" in verified) {
        return reply.status(401).send({ error: verified.message, code: verified.errorCode });
      }
    }
    let audio: Buffer | undefined;
    let mimeType = "audio/webm";
    const options: Record<string, string> = {};
    for await (const part of request.parts({ limits: { files: 1, fields: 2, fileSize: 15 * 1024 * 1024 } })) {
      if (part.type === "file") {
        if (!part.mimetype.startsWith("audio/")) return reply.status(400).send({ error: "Expected audio" });
        mimeType = part.mimetype;
        audio = await part.toBuffer();
      } else if (part.fieldname === "mode" || part.fieldname === "languageCode") {
        options[part.fieldname] = String(part.value);
      }
    }
    const parsed = VoiceTranscriptionOptionsSchema.safeParse(options);
    if (!parsed.success || !audio?.length) return reply.status(400).send({ error: "Invalid voice clip or mode" });
    try {
      const result = await transcribe({
        audioBase64: audio.toString("base64"), mimeType, languageCode: parsed.data.languageCode
      }, parsed.data.mode === "hindi-hinglish");
      return VoiceTranscriptionSchema.parse(result);
    } catch (err) {
      if (err instanceof VoiceAsrError) return reply.status(err.statusCode).send({ error: err.message, code: err.code });
      return reply.status(502).send({ error: "Speech transcription failed", code: "ASR_FAILED" });
    }
  });

  app.get(
    "/api/v1/catalog/presets",
    {
      schema: {
        tags: ["Catalog"],
        summary: "List seeded Indian SKUs for a store preset",
        querystring: {
          type: "object",
          properties: {
            preset: {
              type: "string",
              enum: StorePresetSchema.options,
              default: "kirana"
            }
          }
        }
      }
    },
    async (request, reply) => {
      const query = request.query as { preset?: string };
      const parsed = StorePresetSchema.safeParse(query.preset ?? "kirana");
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid store preset", issues: parsed.error.issues });
      }
      return {
        preset: parsed.data,
        items: getCatalogForPreset(parsed.data)
      };
    }
  );

  app.post(
    "/api/v1/sandbox/parse",
    {
      schema: {
        tags: ["Voice Sandbox"],
        summary: "Parse code-mixed Hinglish command into staged TransactionDraft",
        body: {
          type: "object",
          required: ["transcript"],
          properties: {
            transcript: {
              type: "string",
              examples: ["Ramesh ko 2 kilo chawal, 1 litre doodh, 100 rupaye jama, baaki mahine ke end mein"]
            },
            preset: {
              type: "string",
              enum: StorePresetSchema.options,
              default: "kirana"
            },
            activeResult: {
              type: ["object", "null"],
              additionalProperties: true,
              description: "Optional active Draft Card snapshot for in-place CORRECTION commands"
            }
          }
        }
      }
    },
    async (request, reply) => {
      const parsed = SandboxParseRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid request body", issues: parsed.error.issues });
      }
      const context =
        parsed.data.catalog || parsed.data.customers
          ? {
              ...(parsed.data.catalog ? { catalog: parsed.data.catalog } : {}),
              ...(parsed.data.customers ? { customers: parsed.data.customers } : {})
            }
          : undefined;
      return parseSandboxUtterance(
        parsed.data.transcript,
        parsed.data.preset,
        parsed.data.activeResult ?? undefined,
        context
      );
    }
  );

  app.post(
    "/api/v1/voice/parse",
    {
      schema: {
        tags: ["Voice"],
        summary: "Full voice pipeline: optional Sarvam ASR -> pg_trgm candidates -> deterministic + Gemini extraction",
        body: {
          type: "object",
          properties: {
            transcript: { type: "string" },
            audioBase64: { type: "string" },
            mimeType: { type: "string", default: "audio/webm" },
            durationMs: { type: "number" },
            languageCode: { type: "string", default: "unknown" },
            shopId: { type: "string" },
            preset: { type: "string", enum: StorePresetSchema.options, default: "kirana" },
            activeResult: { type: ["object", "null"], additionalProperties: true }
          }
        }
      }
    },
    async (request, reply) => {
      let rawInput: unknown = request.body;
      if (typeof request.isMultipart === "function" && request.isMultipart()) {
        const fields: Record<string, unknown> = {};
        let fileBuffer: Buffer | null = null;
        let fileMime = "audio/webm";
        for await (const part of request.parts()) {
          if (part.type === "file") {
            fileBuffer = await part.toBuffer();
            fileMime = part.mimetype || "audio/webm";
          } else {
            const rawVal = typeof part.value === "string" ? part.value : String(part.value ?? "");
            if (part.fieldname === "durationMs") {
              const num = Number(rawVal);
              if (Number.isFinite(num)) fields[part.fieldname] = num;
            } else if (part.fieldname === "activeResult" || part.fieldname === "catalog" || part.fieldname === "customers") {
              try {
                fields[part.fieldname] = JSON.parse(rawVal);
              } catch {
                // Ignore malformed optional JSON metadata fields
              }
            } else if (rawVal.trim()) {
              fields[part.fieldname] = rawVal.trim();
            }
          }
        }
        if (fileBuffer && fileBuffer.length > 0) {
          fields["audioBase64"] = fileBuffer.toString("base64");
          fields["mimeType"] = fileMime;
        }
        rawInput = fields;
      }

      const parsed = VoiceParseRequestSchema.safeParse(rawInput);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid voice parse request", issues: parsed.error.issues });
      }

      const payload = parsed.data;
      let transcriptText = payload.transcript?.trim() ?? "";

      // Step 1: Transcribe audio via local SYSTRAN/faster-whisper or Sarvam ASR
      if (!transcriptText && payload.audioBase64) {
        try {
          const result = await transcribe({
            audioBase64: payload.audioBase64,
            mimeType: payload.mimeType,
            languageCode: payload.languageCode,
            ...(payload.durationMs !== undefined ? { durationMs: payload.durationMs } : {})
          });
          transcriptText = result.transcript;
        } catch (err) {
          if (err instanceof VoiceAsrError) {
            return reply.status(err.statusCode).send({ error: err.message, code: err.code });
          }
          return reply.status(502).send({ error: "Speech transcription failed", code: "ASR_FAILED" });
        }
      }

      // Guard ultra-short noise even on text+durationMs submissions
      if (payload.durationMs !== undefined && payload.durationMs < 500 && !transcriptText) {
        return reply.status(400).send({
          error: "Audio clip under 0.5s; speak clearly and retry.",
          code: "AUDIO_TOO_SHORT"
        });
      }

      // Step 2: Enforce active Bearer auth & session revocation before retrieving private PostgreSQL shop candidates
      let effectiveCatalog: SeedSku[] | undefined = payload.catalog;
      let effectiveCustomers: SeedCustomer[] | undefined = payload.customers;
      const authHeader = request.headers.authorization;

      if ((payload.shopId || authHeader) && deps.dbHandle) {
        const verified = await verifyActiveBearerToken(authHeader, deps.dbHandle);
        if ("errorCode" in verified) {
          return reply.status(401).send({
            error: verified.message,
            code: verified.errorCode
          });
        }
        const targetShopId = payload.shopId ?? verified.shopId;
        if (verified.shopId !== targetShopId) {
          return reply.status(403).send({
            error: "Forbidden: token shopId does not match request shopId",
            code: "FORBIDDEN"
          });
        }
        const retrieved = await retrieveShopVoiceCandidates(
          deps.dbHandle,
          targetShopId,
          transcriptText,
          payload.preset
        );
        if (retrieved) {
          effectiveCatalog = retrieved.catalog;
          effectiveCustomers = retrieved.customers;
        }
      }

      const context =
        effectiveCatalog || effectiveCustomers
          ? {
              ...(effectiveCatalog ? { catalog: effectiveCatalog } : {}),
              ...(effectiveCustomers ? { customers: effectiveCustomers } : {})
            }
          : undefined;

      // Step 3: Run deterministic multilingual extraction first
      const deterministic = parseSandboxUtterance(
        transcriptText,
        payload.preset,
        payload.activeResult ?? undefined,
        context
      );

      // Step 4: Upgrade complex/unmatched non-correction/non-query utterances via Gemini primary or Ollama fallback
      const canRunAi =
        deps.geminiClient !== null ||
        deps.aiService !== undefined ||
        deps.geminiExtractor !== undefined;
      const shouldTryAi =
        canRunAi &&
        deterministic.draft.intent === "SALE" &&
        !deterministic.draft.voiceAction &&
        deterministic.draft.items.length === 0;

      if (shouldTryAi) {
        const aiResult = await runGemini({
          client: deps.geminiClient,
          ...(deps.aiService ? { aiService: deps.aiService } : {}),
          transcript: transcriptText,
          preset: payload.preset,
          catalog: effectiveCatalog ?? getCatalogForPreset(payload.preset),
          customers: effectiveCustomers ?? STARTER_CUSTOMERS
        });
        if (aiResult && (aiResult.draft.items.length > 0 || aiResult.draft.intent !== "SALE")) {
          return {
            ...aiResult,
            transcript: transcriptText,
            engine: "gemini" as const
          };
        }
      }

      return {
        ...deterministic,
        transcript: transcriptText,
        engine: "deterministic" as const
      };
    }
  );
}

export function buildVoiceFallbackSummary(result: SandboxParseResult): string {
  return result.englishSummary || `${buildEnglishSummary(result.draft, result.subtotalPaise)} (₹${formatPaiseAsRupees(result.subtotalPaise)})`;
}

export function getDefaultVoiceSeed(): { catalog: SeedSku[]; customers: SeedCustomer[]; preset: StorePreset } {
  return { catalog: STARTER_CATALOG, customers: STARTER_CUSTOMERS, preset: "kirana" };
}
