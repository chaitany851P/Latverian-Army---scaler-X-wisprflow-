import { shops, withShopTx, withSystemScope, type DbHandle } from "@voicekhata/db";
import { AuthLoginRequestSchema, AuthLoginResponseSchema } from "@voicekhata/shared";
import { eq, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { normalizePhone, requireShopAuth, signAuthToken, verifyPin } from "../../lib/auth.js";
import { mapShopRowToSummary } from "../../lib/shop-math.js";

export interface AuthRoutesDeps {
  dbHandle: DbHandle | null;
}

export async function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): Promise<void> {
  app.post(
    "/api/v1/auth/login",
    {
      schema: {
        tags: ["Auth"],
        summary: "Owner phone + PIN login returning a shop-scoped Bearer token"
      }
    },
    async (request, reply) => {
      if (!deps.dbHandle) {
        return reply.status(503).send({
          error: "Database is not configured",
          code: "DB_UNAVAILABLE"
        });
      }

      const parsed = AuthLoginRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid login request",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const rawTrimmedPhone = parsed.data.ownerPhone.trim();
      const normalizedPhone = normalizePhone(rawTrimmedPhone);

      const shop = await withSystemScope(deps.dbHandle.db, async (tx) => {
        const [found] = await tx
          .select()
          .from(shops)
          .where(or(eq(shops.ownerPhone, normalizedPhone), eq(shops.ownerPhone, rawTrimmedPhone)))
          .limit(1);
        return found ?? null;
      });

      if (!shop || !shop.pinHash || !verifyPin(parsed.data.pin, shop.pinHash)) {
        return reply.status(401).send({
          error: "Invalid phone number or PIN",
          code: "INVALID_CREDENTIALS"
        });
      }

      const { token, expiresAt } = signAuthToken(shop.id);
      const response = AuthLoginResponseSchema.parse({
        token,
        expiresAt,
        shop: mapShopRowToSummary(shop)
      });

      return reply.status(200).send(response);
    }
  );

  app.get(
    "/api/v1/shops",
    {
      schema: {
        tags: ["Auth"],
        summary: "Return the authenticated shop's minimal non-sensitive summary"
      }
    },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const rows = await withShopTx(deps.dbHandle.db, auth.shopId, async (tx) => {
        return tx
          .select({
            id: shops.id,
            name: shops.name,
            presetType: shops.presetType,
            defaultLanguage: shops.defaultLanguage,
            gstMode: shops.gstMode,
            upiVpa: shops.upiVpa,
            gstin: shops.gstin,
            openingCashPaise: shops.openingCashPaise,
            expiryAlertDays: shops.expiryAlertDays,
            isOnboarded: shops.isOnboarded
          })
          .from(shops)
          .where(eq(shops.id, auth.shopId))
          .limit(1);
      });

      return reply.status(200).send({
        shops: rows.map((row) =>
          mapShopRowToSummary({ ...row, ownerPhone: null }, { includeOwnerPhone: false })
        )
      });
    }
  );

  app.post(
    "/api/v1/auth/logout",
    {
      schema: {
        tags: ["Auth"],
        summary: "Stateless logout acknowledgement"
      }
    },
    async (_request, reply) => {
      return reply.status(200).send({
        ok: true,
        loggedOut: true
      });
    }
  );
}
