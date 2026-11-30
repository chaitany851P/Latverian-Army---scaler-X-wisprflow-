import Fastify from "fastify";
import { HealthResponseSchema, TransactionDraftSchema } from "@voicekhata/shared";
import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { registerVoiceRoutes } from "./modules/voice/voice.routes.js";

describe("API health, OpenAPI playground, and voice sandbox endpoints", () => {
  const appPromise = buildApp({ allowedOrigin: "http://localhost:3000" });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
  });

  it("GET /healthz returns valid HealthResponseSchema payload", async () => {
    const app = await appPromise;
    const response = await app.inject({ method: "GET", url: "/healthz" });

    expect(response.statusCode).toBe(200);
    expect(HealthResponseSchema.safeParse(response.json()).success).toBe(true);
  });

  it("GET /api/v1/health returns valid HealthResponseSchema payload", async () => {
    const app = await appPromise;
    const response = await app.inject({ method: "GET", url: "/api/v1/health" });

    expect(response.statusCode).toBe(200);
    expect(HealthResponseSchema.safeParse(response.json()).success).toBe(true);
  });

  it("GET /reference/ renders Scalar interactive API documentation for humans", async () => {
    const app = await appPromise;
    const response = await app.inject({ method: "GET", url: "/reference/" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");

    const specResponse = await app.inject({ method: "GET", url: "/reference/openapi.json" });
    expect(specResponse.statusCode).toBe(200);
    expect((specResponse.json() as { openapi: string }).openapi).toMatch(/^3\./);
  });

  it("GET /api/v1/catalog/presets returns seeded items and rejects bad presets", async () => {
    const app = await appPromise;
    const ok = await app.inject({ method: "GET", url: "/api/v1/catalog/presets?preset=dairy" });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { items: unknown[] }).items.length).toBeGreaterThan(0);

    const bad = await app.inject({ method: "GET", url: "/api/v1/catalog/presets?preset=invalid_shop" });
    expect(bad.statusCode).toBe(400);
  });

  it("POST /api/v1/sandbox/parse returns valid TransactionDraft and rejects empty transcript", async () => {
    const app = await appPromise;
    const ok = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/parse",
      payload: {
        transcript: "Ramesh ko 2 kilo chawal, 1 litre doodh, 100 rupaye jama",
        preset: "kirana"
      }
    });
    expect(ok.statusCode).toBe(200);
    const body = ok.json() as { draft: unknown };
    expect(TransactionDraftSchema.safeParse(body.draft).success).toBe(true);

    const hindi = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/parse",
      payload: {
        transcript: "रमेश भाई के खाते में 2 किलो खान 20 रुपए किलो",
        preset: "kirana"
      }
    });
    expect(hindi.statusCode).toBe(200);
    const hindiJson = hindi.json() as {
      subtotalPaise: number;
      draft: { paymentSplit: { udhaarPaise: number }; items: Array<{ skuId: string }> };
    };
    expect(hindiJson.draft.items[0]?.skuId).toBe("SKU_SUGAR");
    expect(hindiJson.subtotalPaise).toBe(4000);
    expect(hindiJson.draft.paymentSplit.udhaarPaise).toBe(4000);

    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/parse",
      payload: { transcript: "" }
    });
    expect(bad.statusCode).toBe(400);
  });

  it("POST /api/v1/sandbox/parse supports in-place CORRECTION when activeResult is provided", async () => {
    const app = await appPromise;
    const initial = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/parse",
      payload: {
        transcript: "रमेश भाई के खाते में 2 किलो खान 20 रुपए किलो",
        preset: "kirana"
      }
    });
    expect(initial.statusCode).toBe(200);
    const activeResult = initial.json();

    const corrected = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/parse",
      payload: {
        transcript: "Nahi 2 nahi 1 kilo",
        preset: "kirana",
        activeResult
      }
    });
    expect(corrected.statusCode).toBe(200);
    const body = corrected.json() as {
      subtotalPaise: number;
      draft: { intent: string; items: Array<{ skuId: string; quantityBase: number }> };
    };
    expect(body.draft.intent).toBe("CORRECTION");
    expect(body.draft.items[0]?.skuId).toBe("SKU_SUGAR");
    expect(body.draft.items[0]?.quantityBase).toBe(1000);
    expect(body.subtotalPaise).toBe(2000);
  });

  it("GET /healthz returns 503 degraded when DATABASE_URL is unreachable", async () => {
    const previousDbUrl = process.env["DATABASE_URL"];
    process.env["DATABASE_URL"] = "postgresql://voicekhata:bad@127.0.0.1:1/voicekhata";
    const failingApp = await buildApp({ allowedOrigin: "http://localhost:3000" });
    try {
      const response = await failingApp.inject({ method: "GET", url: "/healthz" });
      expect(response.statusCode).toBe(503);
      const parsed = HealthResponseSchema.safeParse(response.json());
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.status).toBe("degraded");
      }

      const checkSlugRes = await failingApp.inject({
        method: "GET",
        url: "/api/v1/shops/check-slug?slug=patel"
      });
      expect(checkSlugRes.statusCode).toBe(503);
      expect((checkSlugRes.json() as { code: string }).code).toMatch(/^DB_/);
    } finally {
      await failingApp.close();
      if (previousDbUrl === undefined) {
        delete process.env["DATABASE_URL"];
      } else {
        process.env["DATABASE_URL"] = previousDbUrl;
      }
    }
  });

  it("returns 404 for unknown routes", async () => {
    const app = await appPromise;
    const response = await app.inject({ method: "GET", url: "/api/v1/nonexistent" });

    expect(response.statusCode).toBe(404);
  });

  it("POST /api/v1/voice/parse parses grams, queries, purchases, owner draws, and custom catalogs", async () => {
    const app = await appPromise;

    const gramSale = await app.inject({
      method: "POST",
      url: "/api/v1/voice/parse",
      payload: { transcript: "500 gram chawal", preset: "kirana" }
    });
    expect(gramSale.statusCode).toBe(200);
    const gramBody = gramSale.json() as {
      engine: string;
      subtotalPaise: number;
      candidateCustomers: unknown[];
      draft: { items: Array<{ quantityBase: number; lineTotalPaise: number }> };
    };
    expect(gramBody.engine).toBe("deterministic");
    expect(gramBody.subtotalPaise).toBe(4500);
    expect(gramBody.candidateCustomers.length).toBe(0);
    expect(gramBody.draft.items[0]?.quantityBase).toBe(500);

    const queryRes = await app.inject({
      method: "POST",
      url: "/api/v1/voice/parse",
      payload: { transcript: "Kaunsa saaman nahi bik raha?", preset: "kirana" }
    });
    expect(queryRes.statusCode).toBe(200);
    const queryBody = queryRes.json() as {
      draft: { intent: string; querySpec?: { queryId: string } };
    };
    expect(queryBody.draft.intent).toBe("QUERY");
    expect(queryBody.draft.querySpec?.queryId).toBe("DEAD_STOCK_CAPITAL");

    const purchaseRes = await app.inject({
      method: "POST",
      url: "/api/v1/voice/parse",
      payload: { transcript: "2 bori chawal aaya", preset: "kirana" }
    });
    expect(purchaseRes.statusCode).toBe(200);
    const purchaseBody = purchaseRes.json() as {
      draft: { intent: string; items: Array<{ quantityBase: number }> };
    };
    expect(purchaseBody.draft.intent).toBe("PURCHASE");
    expect(purchaseBody.draft.items[0]?.quantityBase).toBe(100000);

    const customCatalogRes = await app.inject({
      method: "POST",
      url: "/api/v1/voice/parse",
      payload: {
        transcript: "2 pack paneer",
        preset: "dairy",
        catalog: [
          {
            skuId: "SKU_LIVE_PANEER",
            canonicalName: "Fresh Malai Paneer 200g",
            aliases: ["paneer"],
            presets: ["dairy"],
            skuType: "packed",
            unitLabel: "pack",
            baseMultiplier: 1,
            sellPricePaise: 9500,
            gstPercent: 5,
            isMrpInclusive: true
          }
        ]
      }
    });
    expect(customCatalogRes.statusCode).toBe(200);
    const customBody = customCatalogRes.json() as {
      subtotalPaise: number;
      draft: { items: Array<{ skuId: string }> };
    };
    expect(customBody.draft.items[0]?.skuId).toBe("SKU_LIVE_PANEER");
    expect(customBody.subtotalPaise).toBe(19000);
  });

  it("POST /api/v1/voice/parse rejects <500ms audio and surfaces missing SARVAM_API_KEY cleanly", async () => {
    const app = await appPromise;

    const shortAudio = await app.inject({
      method: "POST",
      url: "/api/v1/voice/parse",
      payload: {
        audioBase64: "AAAA",
        mimeType: "audio/webm",
        durationMs: 300
      }
    });
    expect(shortAudio.statusCode).toBe(400);
    expect((shortAudio.json() as { code: string }).code).toBe("AUDIO_TOO_SHORT");

    const prevSarvamKey = process.env["SARVAM_API_KEY"];
    delete process.env["SARVAM_API_KEY"];
    try {
      const noKey = await app.inject({
        method: "POST",
        url: "/api/v1/voice/parse",
        payload: {
          audioBase64: Buffer.alloc(300, 1).toString("base64"),
          mimeType: "audio/webm",
          durationMs: 1200
        }
      });
      expect(noKey.statusCode).toBe(503);
      expect((noKey.json() as { code: string }).code).toBe("ASR_UNCONFIGURED");
    } finally {
      if (prevSarvamKey !== undefined) {
        process.env["SARVAM_API_KEY"] = prevSarvamKey;
      }
    }

    const emptyPayload = await app.inject({
      method: "POST",
      url: "/api/v1/voice/parse",
      payload: { preset: "kirana" }
    });
    expect(emptyPayload.statusCode).toBe(400);
  });

  it("POST /api/v1/voice/parse orchestrates Sarvam ASR -> deterministic & Gemini upgrade with graceful fallback", async () => {
    const mockApp = Fastify();
    let geminiCalls = 0;

    await registerVoiceRoutes(mockApp, {
      dbHandle: null,
      geminiClient: {} as never,
      sarvamTranscriber: async () => ({
        transcript: "ek pack saffron",
        languageCode: "hi-IN"
      }),
      geminiExtractor: async ({ transcript }) => {
        geminiCalls += 1;
        if (transcript.includes("saffron")) {
          return {
            draft: {
              intent: "SALE",
              rawTranscript: transcript,
              items: [
                {
                  skuId: "SKU_SAFFRON_1G",
                  canonicalName: "Kashmiri Saffron 1g",
                  quantityBase: 1,
                  unitLabel: "pack",
                  unitPricePaise: 35000,
                  lineTotalPaise: 35000,
                  confidence: 0.91
                }
              ],
              paymentSplit: { cashPaise: 35000, upiPaise: 0, udhaarPaise: 0 },
              needsConfirmation: true,
              ambiguousFields: []
            },
            normalizedTranscript: transcript,
            englishSummary: "Bill: Kashmiri Saffron 1g (1 pack) | Total ₹350.00",
            subtotalPaise: 35000,
            taxPaise: 0,
            candidateCustomers: [],
            candidateSkus: [],
            warnings: []
          };
        }
        return null;
      }
    });

    try {
      const audioUpgraded = await mockApp.inject({
        method: "POST",
        url: "/api/v1/voice/parse",
        payload: {
          audioBase64: "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZw==",
          mimeType: "audio/webm",
          durationMs: 1400
        }
      });
      expect(audioUpgraded.statusCode).toBe(200);
      const upgradedBody = audioUpgraded.json() as {
        engine: string;
        subtotalPaise: number;
        draft: { items: Array<{ skuId: string }> };
      };
      expect(upgradedBody.engine).toBe("gemini");
      expect(upgradedBody.subtotalPaise).toBe(35000);
      expect(upgradedBody.draft.items[0]?.skuId).toBe("SKU_SAFFRON_1G");
      expect(geminiCalls).toBe(1);

      const fallbackToDeterministic = await mockApp.inject({
        method: "POST",
        url: "/api/v1/voice/parse",
        payload: {
          transcript: "2 kilo unknownitemxyz"
        }
      });
      expect(fallbackToDeterministic.statusCode).toBe(200);
      expect((fallbackToDeterministic.json() as { engine: string }).engine).toBe("deterministic");
      expect(geminiCalls).toBe(2);
    } finally {
      await mockApp.close();
    }
  });

  it("POST /api/v1/voice/parse uses local faster-whisper sidecar in auto mode and short-circuits ASR_EMPTY", async () => {
    const mockApp = Fastify();
    let sarvamCalls = 0;
    const prevProvider = process.env["VOICE_ASR_PROVIDER"];
    process.env["VOICE_ASR_PROVIDER"] = "auto";

    await registerVoiceRoutes(mockApp, {
      dbHandle: {} as never,
      geminiClient: null,
      sarvamTranscriber: async () => {
        sarvamCalls += 1;
        return { transcript: "fallback", languageCode: "hi-IN", provider: "sarvam" };
      },
      localAsrTranscriber: async ({ audioBase64 }) => {
        if (audioBase64.startsWith("EMPTY")) {
          const { VoiceAsrError } = await import("./modules/voice/sarvam-client.js");
          throw new VoiceAsrError("ASR_EMPTY", "Clear speech not detected in audio clip.", 400);
        }
        return {
          transcript: "500 gram chawal",
          languageCode: "hi",
          provider: "local-faster-whisper"
        };
      }
    });

    try {
      const okLocal = await mockApp.inject({
        method: "POST",
        url: "/api/v1/voice/parse",
        payload: {
          audioBase64: Buffer.alloc(320, 2).toString("base64"),
          mimeType: "audio/webm",
          durationMs: 1100
        }
      });
      expect(okLocal.statusCode).toBe(200);
      expect((okLocal.json() as { subtotalPaise: number }).subtotalPaise).toBe(4500);
      expect(sarvamCalls).toBe(0);

      // Verify ASR_EMPTY short-circuits without falling through to Sarvam
      const emptyLocal = await mockApp.inject({
        method: "POST",
        url: "/api/v1/voice/parse",
        payload: {
          audioBase64: "EMPTY" + Buffer.alloc(320, 1).toString("base64"),
          mimeType: "audio/webm",
          durationMs: 1100
        }
      });
      expect(emptyLocal.statusCode).toBe(400);
      expect((emptyLocal.json() as { code: string }).code).toBe("ASR_EMPTY");
      expect(sarvamCalls).toBe(0);

      // Verify shopId without Authorization header is rejected (401)
      const unauthShop = await mockApp.inject({
        method: "POST",
        url: "/api/v1/voice/parse",
        payload: {
          transcript: "500 gram chawal",
          shopId: "11111111-1111-4111-8111-111111111111"
        }
      });
      expect(unauthShop.statusCode).toBe(401);
      expect((unauthShop.json() as { code: string }).code).toBe("UNAUTHORIZED");
    } finally {
      await mockApp.close();
      if (prevProvider === undefined) {
        delete process.env["VOICE_ASR_PROVIDER"];
      } else {
        process.env["VOICE_ASR_PROVIDER"] = prevProvider;
      }
    }
  });

  it("blocks unauthenticated tenant access on protected shop, khata, inventory, query, and copilot endpoints", async () => {
    const app = await appPromise;
    for (const req of [
      { method: "GET" as const, url: "/api/v1/shops" },
      { method: "GET" as const, url: "/api/v1/bootstrap" },
      { method: "GET" as const, url: "/api/v1/khata" },
      { method: "GET" as const, url: "/api/v1/inventory" },
      { method: "GET" as const, url: "/api/v1/expenses" },
      { method: "GET" as const, url: "/api/v1/copilot/daily" }
    ]) {
      const res = await app.inject({ method: req.method, url: req.url });
      expect([401, 503]).toContain(res.statusCode);
    }
  });
});
