import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import scalarApiReference from "@scalar/fastify-api-reference";
import { createDb } from "@voicekhata/db";
import { HealthResponseSchema } from "@voicekhata/shared";
import Fastify, { type FastifyError } from "fastify";
import { classifyDbInfraError } from "./lib/shop-math.js";
import { createAiService } from "./modules/ai/ai-service.js";
import { registerAiRoutes } from "./modules/ai/ai.routes.js";
import { registerAnalyticsRoutes } from "./modules/analytics/analytics.routes.js";
import { registerAuthRoutes } from "./modules/auth/auth.routes.js";
import { registerCopilotRoutes } from "./modules/copilot/copilot.routes.js";
import { registerExpensesRoutes } from "./modules/expenses/expenses.routes.js";
import { registerInventoryRoutes } from "./modules/inventory/inventory.routes.js";
import { registerKhataRoutes } from "./modules/khata/khata.routes.js";
import { registerQueryRoutes } from "./modules/query/query.routes.js";
import { registerShopsRoutes } from "./modules/shops/shops.routes.js";
import { registerTransactionsRoutes } from "./modules/transactions/transactions.routes.js";
import { registerVoidRoutes } from "./modules/transactions/void.routes.js";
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
  const aiService = createAiService(geminiClient, dbHandle);

  app.addHook("onClose", async () => {
    if (dbHandle) {
      await dbHandle.pool.end();
    }
  });

  await app.register(cors, {
    origin: options.allowedOrigin ?? process.env["APP_ORIGIN"] ?? "http://localhost:3000"
  });

  await app.register(multipart, {
    limits: {
      fileSize: 15 * 1024 * 1024
    }
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute"
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "M.U.N.I.M.J.I. API & Sandbox Playground",
        description: "Interactive OpenAPI tester for M.U.N.I.M.J.I. voice billing, catalog presets, and health endpoints.",
        version: "0.1.0"
      }
    }
  });

  app.setErrorHandler((err: FastifyError, request, reply) => {
    const infra = classifyDbInfraError(err);
    if (infra) {
      request.log.error({ err, code: infra.code }, infra.message);
      void reply.status(infra.statusCode).send({
        error: infra.message,
        code: infra.code
      });
      return;
    }
    const statusCode =
      typeof err.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;
    if (statusCode >= 500) {
      request.log.error({ err }, "Unhandled server error");
    }
    void reply.status(statusCode).send({
      error: statusCode >= 500 ? "Internal server error" : err.message,
      code: err.code ?? (statusCode >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST")
    });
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
      let status: "ok" | "degraded" = dbHandle === null && process.env["NODE_ENV"] === "production" ? "degraded" : "ok";
      let dbStatus: "connected" | "unconfigured" | "error" = dbHandle ? "connected" : "unconfigured";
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
          dbStatus = "error";
        } finally {
          if (timer !== undefined) {
            clearTimeout(timer);
          }
        }
      }
      const aiState = aiService.getStatus();
      const payload = HealthResponseSchema.parse({
        status,
        service: aiState.geminiConfigured ? "voicekhata-api+ai" : "voicekhata-api",
        timestamp: new Date().toISOString(),
        db: dbStatus,
        aiProvider: aiState.mode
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
    await registerVoiceRoutes(instance, { dbHandle, geminiClient, aiService });
  });

  await app.register(async (instance) => {
    await registerAiRoutes(instance, { aiService });
  });

  await app.register(async (instance) => {
    await registerAuthRoutes(instance, { dbHandle });
  });

  await app.register(async (instance) => {
    await registerShopsRoutes(instance, { dbHandle });
  });

  await app.register(async (instance) => {
    await registerTransactionsRoutes(instance, { dbHandle });
  });

  await app.register(async (instance) => {
    await registerVoidRoutes(instance, { dbHandle });
  });

  await app.register(async (instance) => {
    await registerKhataRoutes(instance, { dbHandle });
  });

  await app.register(async (instance) => {
    await registerExpensesRoutes(instance, { dbHandle });
  });

  await app.register(async (instance) => {
    await registerInventoryRoutes(instance, { dbHandle });
  });

  await app.register(async (instance) => {
    await registerCopilotRoutes(instance, { dbHandle, aiService });
  });

  await app.register(async (instance) => {
    await registerQueryRoutes(instance, { dbHandle, aiService });
  });

  await app.register(async (instance) => {
    await registerAnalyticsRoutes(instance, { dbHandle });
  });

  return app;
}
