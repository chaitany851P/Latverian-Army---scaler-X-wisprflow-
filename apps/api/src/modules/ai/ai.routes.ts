import { TranslateRequestSchema, TranslateResponseSchema } from "@voicekhata/shared";
import type { FastifyInstance } from "fastify";
import type { UnifiedAiService } from "./ai-service.js";

export interface AiRoutesDeps {
  aiService: UnifiedAiService;
}

export async function registerAiRoutes(app: FastifyInstance, deps: AiRoutesDeps): Promise<void> {
  app.post(
    "/api/v1/i18n/translate",
    {
      schema: {
        tags: ["AI"],
        summary: "Translate dynamic retail UI strings using translation_cache + Gemini/Ollama"
      }
    },
    async (request, reply) => {
      const parsed = TranslateRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid translation request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const result = await deps.aiService.translateTexts({
        texts: parsed.data.texts,
        targetLanguage: parsed.data.targetLanguage,
        contextDomain: parsed.data.contextDomain
      });

      return reply.status(200).send(
        TranslateResponseSchema.parse({
          targetLanguage: parsed.data.targetLanguage,
          translations: result.translations,
          provider: result.provider,
          cachedCount: result.cachedCount
        })
      );
    }
  );
}
