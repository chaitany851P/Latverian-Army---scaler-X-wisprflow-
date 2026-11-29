import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import scalarApiReference from "@scalar/fastify-api-reference";
import { createDb } from "@voicekhata/db";
import { HealthResponseSchema } from "@voicekhata/shared";
import Fastify from "fastify";
import { createGeminiClient } from "./modules/voice/gemini-client.js";
import { registerVoiceRoutes } from "./modules/voice/voice.routes.js";

export interface BuildAppOptions {
  allowedOrigin?: string;
}

export async function buildApp(options: BuildAppOptions = {}) {
  const app = Fastify({
    logger: true
  });

  const dbHandle = process.env["DATABASE_URL"]
    ? createDb(process.env["DATABASE_URL"])
    : null;
  const geminiClient = createGeminiClient();

  app.addHook("onClose", async () => {
    if (dbHandle) {
      await dbHandle.pool.end();
    }
  });

  await app.register(cors, {
    origin: options.allowedOrigin ?? process.env["APP_ORIGIN"] ?? "http://localhost:3000"
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute"
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "VoiceKhata API & Sandbox Playground",
        description: "Interactive OpenAPI tester for VoiceKhata voice billing, catalog presets, and health endpoints.",
        version: "0.1.0"
      }
    }
  });

  await app.register(scalarApiReference, {
    routePrefix: "/reference"
  });

  app.get(
    "/healthz",
    {
      schema: {
        tags: ["Health"],
        summary: "Liveness and Postgres connectivity check"
      }
    },
    async (_request, reply) => {
      let status: "ok" | "degraded" = "ok";
      if (dbHandle) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const queryPromise = dbHandle.pool.query("SELECT 1");
          // Attach noop rejection handler in case the timeout branch wins first
          queryPromise.catch(() => undefined);
          await Promise.race([
            queryPromise,
            new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => reject(new Error("Database ping timed out")), 1500);
            })
          ]);
        } catch {
          status = "degraded";
        } finally {
          if (timer !== undefined) {
            clearTimeout(timer);
          }
        }
      }
      const payload = HealthResponseSchema.parse({
        status,
        service: geminiClient ? "voicekhata-api+ai" : "voicekhata-api",
        timestamp: new Date().toISOString()
      });
      return reply.status(status === "ok" ? 200 : 503).send(payload);
    }
  );

  app.get(
    "/api/v1/health",
    {
      schema: {
        tags: ["Health"],
        summary: "API health check"
      }
    },
    async () => {
      return HealthResponseSchema.parse({
        status: "ok",
        service: "voicekhata-api",
        timestamp: new Date().toISOString()
      });
    }
  );

  // Voice module plugin (teammate non-voice modules register cleanly alongside this)
  await app.register(async (instance) => {
    await registerVoiceRoutes(instance, { dbHandle, geminiClient });
  });

  return app;
}
