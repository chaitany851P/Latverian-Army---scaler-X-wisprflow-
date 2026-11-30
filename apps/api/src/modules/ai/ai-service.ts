import crypto from "node:crypto";
import type { GoogleGenAI } from "@google/genai";
import { translationCache, withSystemScope, type DbHandle } from "@voicekhata/db";
import type { LocaleCode } from "@voicekhata/shared";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

export type AiProviderMode = "auto" | "gemini" | "ollama";

export interface AiGenerateResult<T> {
  data: T;
  provider: "gemini" | "ollama";
}

export interface AiTextResult {
  text: string;
  provider: "gemini" | "ollama";
}

const LANGUAGE_LABELS: Record<LocaleCode, string> = {
  en: "English",
  hi: "Hindi (Devanagari script)",
  gu: "Gujarati (Gujarati script)",
  mr: "Marathi (Devanagari script)",
  pa: "Punjabi (Gurmukhi script)",
  ta: "Tamil",
  te: "Telugu",
  ml: "Malayalam",
  bn: "Bengali",
  kn: "Kannada"
};

function getProviderMode(): AiProviderMode {
  const raw = (process.env["AI_PROVIDER"] ?? "auto").trim().toLowerCase();
  if (raw === "gemini" || raw === "ollama") {
    return raw;
  }
  return "auto";
}

function getTimeoutMs(): number {
  const parsed = Number(process.env["AI_TIMEOUT_MS"] ?? 6000);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 6000;
}

function getGeminiModel(): string {
  return process.env["GEMINI_MODEL"]?.trim() || "gemini-2.5-flash";
}

function getOllamaBaseUrl(): string {
  return (process.env["OLLAMA_BASE_URL"]?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
}

function getOllamaModel(): string {
  return process.env["OLLAMA_MODEL"]?.trim() || "qwen2.5:7b";
}

function stripMarkdownJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1] ? fenced[1].trim() : trimmed;
}

async function callWithTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error("AI request timed out")));
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class UnifiedAiService {
  constructor(
    private readonly geminiClient: GoogleGenAI | null,
    private readonly dbHandle: DbHandle | null
  ) {}

  getStatus(): {
    mode: AiProviderMode;
    geminiConfigured: boolean;
    ollamaUrl: string;
    ollamaModel: string;
  } {
    return {
      mode: getProviderMode(),
      geminiConfigured: this.geminiClient !== null,
      ollamaUrl: getOllamaBaseUrl(),
      ollamaModel: getOllamaModel()
    };
  }

  private async callGeminiRaw(prompt: string, jsonMode: boolean, timeoutMs: number): Promise<string | null> {
    if (!this.geminiClient) {
      return null;
    }
    const client = this.geminiClient;
    const response = await callWithTimeout(async () => {
      return client.models.generateContent({
        model: getGeminiModel(),
        contents: prompt,
        config: {
          ...(jsonMode ? { responseMimeType: "application/json" } : {}),
          temperature: 0
        }
      });
    }, timeoutMs);
    const text = response.text?.trim();
    return text || null;
  }

  private async callOllamaRaw(prompt: string, jsonMode: boolean, timeoutMs: number): Promise<string | null> {
    const baseUrl = getOllamaBaseUrl();
    const model = getOllamaModel();
    return callWithTimeout(async (signal) => {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          model,
          stream: false,
          ...(jsonMode ? { format: "json" } : {}),
          options: { temperature: 0 },
          messages: [{ role: "user", content: prompt }]
        })
      });
      if (!res.ok) {
        throw new Error(`Ollama HTTP ${res.status}`);
      }
      const data = (await res.json()) as { message?: { content?: string } };
      return data.message?.content?.trim() || null;
    }, timeoutMs);
  }

  async generateStructuredJson<T>(
    prompt: string,
    schema: z.ZodType<T>,
    timeoutMs = getTimeoutMs()
  ): Promise<AiGenerateResult<T> | null> {
    const mode = getProviderMode();
    const order: Array<"gemini" | "ollama"> =
      mode === "ollama"
        ? ["ollama", "gemini"]
        : mode === "gemini"
          ? ["gemini"]
          : ["gemini", "ollama"];

    for (const provider of order) {
      if (provider === "gemini" && !this.geminiClient) {
        continue;
      }
      try {
        const raw =
          provider === "gemini"
            ? await this.callGeminiRaw(prompt, true, timeoutMs)
            : await this.callOllamaRaw(prompt, true, timeoutMs);
        if (!raw) continue;
        const parsedJson = JSON.parse(stripMarkdownJsonFence(raw));
        const validated = schema.safeParse(parsedJson);
        if (validated.success) {
          return { data: validated.data, provider };
        }
      } catch (err) {
        console.warn(`[ai] ${provider} structured extraction skipped:`, err instanceof Error ? err.message : err);
      }
    }
    return null;
  }

  async generateText(prompt: string, timeoutMs = getTimeoutMs()): Promise<AiTextResult | null> {
    const mode = getProviderMode();
    const order: Array<"gemini" | "ollama"> =
      mode === "ollama"
        ? ["ollama", "gemini"]
        : mode === "gemini"
          ? ["gemini"]
          : ["gemini", "ollama"];

    for (const provider of order) {
      if (provider === "gemini" && !this.geminiClient) {
        continue;
      }
      try {
        const raw =
          provider === "gemini"
            ? await this.callGeminiRaw(prompt, false, timeoutMs)
            : await this.callOllamaRaw(prompt, false, timeoutMs);
        if (raw) {
          return { text: raw, provider };
        }
      } catch (err) {
        console.warn(`[ai] ${provider} text generation skipped:`, err instanceof Error ? err.message : err);
      }
    }
    return null;
  }

  async translateTexts(params: {
    texts: string[];
    targetLanguage: LocaleCode;
    contextDomain?: string;
  }): Promise<{ translations: string[]; provider: string; cachedCount: number }> {
    const { texts, targetLanguage } = params;
    const contextDomain = params.contextDomain ?? "retail";
    if (texts.length === 0 || targetLanguage === "en") {
      return { translations: [...texts], provider: "passthrough", cachedCount: texts.length };
    }

    const hashes = texts.map((text) =>
      crypto.createHash("sha256").update(`${targetLanguage}:${contextDomain}:${text}`).digest("hex")
    );
    const cachedByHash = new Map<string, string>();

    if (this.dbHandle) {
      try {
        const rows = await withSystemScope(this.dbHandle.db, async (tx) => {
          return tx
            .select({
              sourceHash: translationCache.sourceHash,
              translatedText: translationCache.translatedText
            })
            .from(translationCache)
            .where(
              and(
                eq(translationCache.targetLang, targetLanguage),
                inArray(translationCache.sourceHash, hashes)
              )
            );
        });
        for (const r of rows) {
          cachedByHash.set(r.sourceHash, r.translatedText);
        }
      } catch (err) {
        console.warn("[ai] translation_cache lookup warning:", err instanceof Error ? err.message : err);
      }
    }

    const missingIndices: number[] = [];
    const output = texts.map((original, idx) => {
      const hit = cachedByHash.get(hashes[idx] ?? "");
      if (hit) {
        return hit;
      }
      missingIndices.push(idx);
      return original;
    });

    if (missingIndices.length === 0) {
      return { translations: output, provider: "cache", cachedCount: texts.length };
    }

    const missingTexts = missingIndices.map((idx) => texts[idx] ?? "");
    const targetName = LANGUAGE_LABELS[targetLanguage] ?? targetLanguage;
    const TranslationBatchSchema = z.object({
      translations: z.array(z.string()).length(missingTexts.length)
    });

    const prompt = [
      `Translate the following retail/accounting UI strings cleanly into natural ${targetName}.`,
      "Preserve numeric digits, ₹ currency symbols, product/customer proper nouns, and placeholder punctuation.",
      `Return JSON ONLY matching {"translations": string[]} with exact length ${missingTexts.length}.`,
      `INPUT: ${JSON.stringify(missingTexts)}`
    ].join("\n");

    const aiResult = await this.generateStructuredJson(prompt, TranslationBatchSchema, getTimeoutMs());
    if (!aiResult) {
      return {
        translations: output,
        provider: "fallback",
        cachedCount: texts.length - missingIndices.length
      };
    }

    const toInsert: Array<{
      sourceHash: string;
      sourceLang: string;
      targetLang: string;
      sourceText: string;
      translatedText: string;
      provider: string;
    }> = [];

    missingIndices.forEach((origIdx, batchPos) => {
      const translated = aiResult.data.translations[batchPos]?.trim();
      if (translated) {
        output[origIdx] = translated;
        toInsert.push({
          sourceHash: hashes[origIdx] ?? "",
          sourceLang: "en",
          targetLang: targetLanguage,
          sourceText: texts[origIdx] ?? "",
          translatedText: translated,
          provider: aiResult.provider
        });
      }
    });

    if (this.dbHandle && toInsert.length > 0) {
      try {
        await withSystemScope(this.dbHandle.db, async (tx) => {
          await tx
            .insert(translationCache)
            .values(toInsert)
            .onConflictDoNothing();
        });
      } catch (err) {
        console.warn("[ai] translation_cache write warning:", err instanceof Error ? err.message : err);
      }
    }

    return {
      translations: output,
      provider: aiResult.provider,
      cachedCount: texts.length - missingIndices.length
    };
  }
}

export function createAiService(
  geminiClient: GoogleGenAI | null,
  dbHandle: DbHandle | null
): UnifiedAiService {
  return new UnifiedAiService(geminiClient, dbHandle);
}
