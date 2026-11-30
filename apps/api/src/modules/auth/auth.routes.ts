import crypto from "node:crypto";
import {
  emailVerificationTokens,
  sessions,
  shopMemberships,
  shops,
  userIdentities,
  users,
  withShopTx,
  withSystemScope,
  type DbHandle,
  type ShopRow,
  type VoiceKhataTx
} from "@voicekhata/db";
import {
  AuthLoginRequestSchema,
  AuthLoginResponseSchema,
  EmailLoginRequestSchema,
  EmailSignupRequestSchema,
  GoogleAuthRequestSchema,
  ResendVerificationRequestSchema,
  VerifyEmailRequestSchema
} from "@voicekhata/shared";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  hashPin,
  hashTokenSha256,
  normalizePhone,
  requireShopAuth,
  signAuthToken,
  verifyAuthToken,
  verifyPin
} from "../../lib/auth.js";
import {
  ApiHttpError,
  computeShopBusinessDate,
  extractPgErrorCode,
  getOrOpenDailyRegister,
  mapShopRowToSummary,
  normalizeShopSlug,
  sendApiError
} from "../../lib/shop-math.js";
import { seedStarterShopData } from "../../lib/shop-seeder.js";
import { sendVerificationEmail } from "./mailer.js";

export interface AuthRoutesDeps {
  dbHandle: DbHandle | null;
}

function getAppBaseUrl(): string {
  return (process.env["APP_BASE_URL"]?.trim() || process.env["APP_ORIGIN"]?.trim() || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
}

async function allocateUniqueSlug(tx: VoiceKhataTx, baseName: string): Promise<string> {
  const baseSlug = normalizeShopSlug(baseName);
  const [existing] = await tx
    .select({ id: shops.id })
    .from(shops)
    .where(eq(shops.slug, baseSlug))
    .limit(1);
  if (!existing) {
    return baseSlug;
  }
  return `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`;
}

async function createDbSession(
  tx: VoiceKhataTx,
  params: { userId: string; shopId: string }
): Promise<{ token: string; expiresAt: string; sessionId: string }> {
  const sessionId = crypto.randomUUID();
  const signed = signAuthToken(params.shopId, 60 * 60 * 24 * 7, {
    userId: params.userId,
    sessionId
  });
  await tx.insert(sessions).values({
    id: sessionId,
    userId: params.userId,
    activeShopId: params.shopId,
    tokenHash: hashTokenSha256(signed.token),
    expiresAt: new Date(signed.expiresAt)
  });
  return { ...signed, sessionId };
}

function toUserSummary(
  user: {
    id: string;
    email: string;
    name: string;
    emailVerifiedAt: Date | null;
    avatarUrl: string | null;
  },
  role = "OWNER"
) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.name,
    emailVerified: user.emailVerifiedAt !== null,
    avatarUrl: user.avatarUrl,
    role
  };
}

export async function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): Promise<void> {
  app.post(
    "/api/v1/auth/signup",
    {
      schema: {
        tags: ["Auth"],
        summary: "Register a new shop owner via email + password and send email verification"
      }
    },
    async (request, reply) => {
      if (!deps.dbHandle) {
        return reply.status(503).send({ error: "Database is not configured", code: "DB_UNAVAILABLE" });
      }
      const parsed = EmailSignupRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid signup payload",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const data = parsed.data;
      const emailNorm = data.email.trim().toLowerCase();
      const rawVerificationToken = crypto.randomBytes(32).toString("hex");
      const verificationUrl = `${getAppBaseUrl()}/verify-email?token=${rawVerificationToken}`;
      const newShopId = crypto.randomUUID();

      let createdUserId: string | null = null;
      try {
        // Step A: Create user, email identity, and verification token under system RLS scope
        const createdUser = await withSystemScope(deps.dbHandle.db, async (tx) => {
          const [dupUser] = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, emailNorm))
            .limit(1);
          if (dupUser) {
            throw new ApiHttpError(409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists");
          }

          const slugHint = normalizeShopSlug(data.slug?.trim() || data.shopName);
          const [dupSlug] = await tx
            .select({ id: shops.id })
            .from(shops)
            .where(eq(shops.slug, slugHint))
            .limit(1);

          const [u] = await tx
            .insert(users)
            .values({
              email: emailNorm,
              name: data.fullName.trim(),
              passwordHash: hashPin(data.password)
            })
            .returning();

          if (!u) {
            throw new Error("Failed to insert user");
          }

          await tx.insert(userIdentities).values({
            userId: u.id,
            provider: "email",
            providerUserId: emailNorm
          });

          await tx.insert(emailVerificationTokens).values({
            userId: u.id,
            email: emailNorm,
            tokenHash: hashTokenSha256(rawVerificationToken),
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
          });

          return {
            user: u,
            finalSlug: dupSlug ? `${slugHint}-${crypto.randomBytes(2).toString("hex")}` : slugHint
          };
        });

        createdUserId = createdUser.user.id;

        // Step B: Create shop, membership, initial register & optional demo seed inside tenant RLS scope
        const createdShop = await withShopTx(deps.dbHandle.db, newShopId, async (tx) => {
          const [shop] = await tx
            .insert(shops)
            .values({
              id: newShopId,
              name: data.shopName.trim(),
              slug: createdUser.finalSlug,
              ownerUserId: createdUser.user.id,
              presetType: data.presetType,
              defaultLanguage: data.defaultLanguage,
              gstMode: "unregistered",
              openingCashPaise: data.openingCashPaise,
              coldStart: !data.seedDemoData,
              isOnboarded: true,
              onboardedAt: new Date()
            })
            .returning();

          if (!shop) {
            throw new Error("Failed to insert shop");
          }

          await tx.insert(shopMemberships).values({
            shopId: shop.id,
            userId: createdUser.user.id,
            role: "OWNER"
          });

          const businessDate = await computeShopBusinessDate(tx, shop.id);
          await seedStarterShopData(tx, {
            shopId: shop.id,
            presetType: data.presetType,
            defaultLanguage: data.defaultLanguage,
            businessDate,
            seedDemoData: data.seedDemoData
          });
          await getOrOpenDailyRegister(tx, shop.id, businessDate);
          return shop;
        });

        // Step C: Create revocable session in system RLS scope
        const session = await withSystemScope(deps.dbHandle.db, async (tx) => {
          return createDbSession(tx, {
            userId: createdUser.user.id,
            shopId: createdShop.id
          });
        });

        const mailResult = await sendVerificationEmail({
          toEmail: emailNorm,
          fullName: createdUser.user.name,
          shopName: createdShop.name,
          verificationUrl
        });

        const response = AuthLoginResponseSchema.parse({
          token: session.token,
          expiresAt: session.expiresAt,
          shop: mapShopRowToSummary(createdShop, { ownerEmail: createdUser.user.email }),
          user: toUserSummary(createdUser.user, "OWNER"),
          requiresEmailVerification: true,
          verificationEmailSent: mailResult.sent,
          ...(process.env["NODE_ENV"] !== "production" && !mailResult.sent
            ? { verificationPreviewUrl: verificationUrl }
            : {})
        });

        return reply.status(201).send(response);
      } catch (err) {
        if (createdUserId) {
          // Rollback unlinked user if shop creation failed
          await withSystemScope(deps.dbHandle.db, async (tx) => {
            await tx.delete(users).where(eq(users.id, createdUserId!));
          }).catch(() => undefined);
        }
        if (err instanceof ApiHttpError) {
          await sendApiError(reply, err);
          return;
        }
        const pgCode = extractPgErrorCode(err);
        if (pgCode === "23505") {
          return reply.status(409).send({
            error: "Email or shop handle already exists",
            code: "CONFLICT"
          });
        }
        throw err;
      }
    }
  );

  app.post(
    "/api/v1/auth/login-email",
    {
      schema: {
        tags: ["Auth"],
        summary: "Login with email and password"
      }
    },
    async (request, reply) => {
      if (!deps.dbHandle) {
        return reply.status(503).send({ error: "Database is not configured", code: "DB_UNAVAILABLE" });
      }
      const parsed = EmailLoginRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid login payload",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      const emailNorm = parsed.data.email.trim().toLowerCase();

      const authData = await withSystemScope(deps.dbHandle.db, async (tx) => {
        const [user] = await tx
          .select()
          .from(users)
          .where(eq(users.email, emailNorm))
          .limit(1);
        if (!user || !user.passwordHash || !verifyPin(parsed.data.password, user.passwordHash)) {
          return null;
        }

        const [membership] = await tx
          .select({
            shop: shops,
            role: shopMemberships.role
          })
          .from(shopMemberships)
          .innerJoin(shops, eq(shops.id, shopMemberships.shopId))
          .where(eq(shopMemberships.userId, user.id))
          .orderBy(asc(shopMemberships.createdAt))
          .limit(1);

        if (!membership) {
          return null;
        }

        const session = await createDbSession(tx, {
          userId: user.id,
          shopId: membership.shop.id
        });

        return { user, shop: membership.shop, role: membership.role, session };
      });

      if (!authData) {
        return reply.status(401).send({
          error: "Invalid email or password",
          code: "INVALID_CREDENTIALS"
        });
      }

      const response = AuthLoginResponseSchema.parse({
        token: authData.session.token,
        expiresAt: authData.session.expiresAt,
        shop: mapShopRowToSummary(authData.shop, { ownerEmail: authData.user.email }),
        user: toUserSummary(authData.user, authData.role),
        requiresEmailVerification: authData.user.emailVerifiedAt === null
      });

      return reply.status(200).send(response);
    }
  );

  app.post(
    "/api/v1/auth/google",
    {
      schema: {
        tags: ["Auth"],
        summary: "Authenticate or sign up with Google ID token"
      }
    },
    async (request, reply) => {
      if (!deps.dbHandle) {
        return reply.status(503).send({ error: "Database is not configured", code: "DB_UNAVAILABLE" });
      }
      const parsed = GoogleAuthRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid Google auth payload",
          code: "VALIDATION_ERROR",
          issues: parsed.error.issues
        });
      }

      let tokenInfo: {
        sub?: string;
        email?: string;
        email_verified?: string | boolean;
        name?: string;
        picture?: string;
        aud?: string;
      };
      try {
        const res = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(parsed.data.idToken)}`
        );
        if (!res.ok) {
          return reply.status(401).send({ error: "Invalid Google ID token", code: "INVALID_GOOGLE_TOKEN" });
        }
        tokenInfo = (await res.json()) as typeof tokenInfo;
      } catch {
        return reply.status(502).send({ error: "Failed to verify Google token", code: "GOOGLE_AUTH_UNAVAILABLE" });
      }

      const expectedClientId = process.env["GOOGLE_CLIENT_ID"]?.trim();
      if (!expectedClientId) {
        return reply.status(501).send({
          error: "Google OAuth is not configured on this server",
          code: "GOOGLE_AUTH_NOT_CONFIGURED"
        });
      }
      if (tokenInfo.aud !== expectedClientId) {
        return reply.status(401).send({ error: "Google token audience mismatch", code: "INVALID_GOOGLE_TOKEN" });
      }

      const email = tokenInfo.email?.trim().toLowerCase();
      const sub = tokenInfo.sub?.trim();
      const emailVerified = tokenInfo.email_verified === true || tokenInfo.email_verified === "true";
      if (!email || !sub || !emailVerified) {
        return reply.status(401).send({ error: "Verified Google email is required", code: "UNVERIFIED_GOOGLE_ACCOUNT" });
      }

      const prep = await withSystemScope(deps.dbHandle.db, async (tx) => {
        let [user] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
        const now = new Date();
        if (!user) {
          const [insertedUser] = await tx
            .insert(users)
            .values({
              email,
              name: tokenInfo.name?.trim() || email.split("@")[0] || "Shop Owner",
              emailVerifiedAt: now,
              avatarUrl: tokenInfo.picture ?? null
            })
            .returning();
          if (!insertedUser) throw new Error("Failed to create Google user");
          user = insertedUser;
        } else if (!user.emailVerifiedAt || (!user.avatarUrl && tokenInfo.picture)) {
          const [updated] = await tx
            .update(users)
            .set({
              emailVerifiedAt: user.emailVerifiedAt ?? now,
              avatarUrl: user.avatarUrl ?? tokenInfo.picture ?? null,
              updatedAt: now
            })
            .where(eq(users.id, user.id))
            .returning();
          if (updated) user = updated;
        }

        await tx
          .insert(userIdentities)
          .values({
            userId: user.id,
            provider: "google",
            providerUserId: sub
          })
          .onConflictDoNothing();

        const [membership] = await tx
          .select({ shop: shops, role: shopMemberships.role })
          .from(shopMemberships)
          .innerJoin(shops, eq(shops.id, shopMemberships.shopId))
          .where(eq(shopMemberships.userId, user.id))
          .orderBy(asc(shopMemberships.createdAt))
          .limit(1);

        let proposedSlug: string | null = null;
        if (!membership) {
          const shopName = parsed.data.shopName?.trim() || `${user.name}'s Shop`;
          proposedSlug = await allocateUniqueSlug(tx, shopName);
        }

        return { user, membership: membership ?? null, proposedSlug };
      });

      let shopRow: ShopRow;
      let role = "OWNER";

      if (prep.membership) {
        shopRow = prep.membership.shop;
        role = prep.membership.role;
      } else {
        const newShopId = crypto.randomUUID();
        const shopName = parsed.data.shopName?.trim() || `${prep.user.name}'s Shop`;
        shopRow = await withShopTx(deps.dbHandle.db, newShopId, async (tx) => {
          const [createdShop] = await tx
            .insert(shops)
            .values({
              id: newShopId,
              name: shopName,
              slug: prep.proposedSlug ?? normalizeShopSlug(shopName),
              ownerUserId: prep.user.id,
              presetType: parsed.data.presetType,
              defaultLanguage: parsed.data.defaultLanguage,
              gstMode: "unregistered",
              openingCashPaise: 0,
              coldStart: !parsed.data.seedDemoData,
              isOnboarded: true,
              onboardedAt: new Date()
            })
            .returning();
          if (!createdShop) throw new Error("Failed to create shop for Google user");

          await tx.insert(shopMemberships).values({
            shopId: createdShop.id,
            userId: prep.user.id,
            role: "OWNER"
          });

          const businessDate = await computeShopBusinessDate(tx, createdShop.id);
          await seedStarterShopData(tx, {
            shopId: createdShop.id,
            presetType: parsed.data.presetType,
            defaultLanguage: parsed.data.defaultLanguage,
            businessDate,
            seedDemoData: parsed.data.seedDemoData
          });
          await getOrOpenDailyRegister(tx, createdShop.id, businessDate);
          return createdShop;
        });
      }

      const session = await withSystemScope(deps.dbHandle.db, async (tx) => {
        return createDbSession(tx, { userId: prep.user.id, shopId: shopRow.id });
      });

      return reply.status(200).send(
        AuthLoginResponseSchema.parse({
          token: session.token,
          expiresAt: session.expiresAt,
          shop: mapShopRowToSummary(shopRow, { ownerEmail: prep.user.email }),
          user: toUserSummary(prep.user, role),
          requiresEmailVerification: false
        })
      );
    }
  );

  const handleVerifyEmail = async (rawToken: string, reply: FastifyReply) => {
    if (!deps.dbHandle) {
      return reply.status(503).send({ error: "Database is not configured", code: "DB_UNAVAILABLE" });
    }
    const tokenHash = hashTokenSha256(rawToken.trim());
    const verified = await withSystemScope(deps.dbHandle.db, async (tx) => {
      const [record] = await tx
        .select()
        .from(emailVerificationTokens)
        .where(and(eq(emailVerificationTokens.tokenHash, tokenHash), isNull(emailVerificationTokens.usedAt)))
        .limit(1);

      if (!record || record.expiresAt.getTime() <= Date.now()) {
        return null;
      }

      const now = new Date();
      await tx
        .update(emailVerificationTokens)
        .set({ usedAt: now })
        .where(eq(emailVerificationTokens.id, record.id));

      const [updatedUser] = await tx
        .update(users)
        .set({ emailVerifiedAt: now, updatedAt: now })
        .where(eq(users.id, record.userId))
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          emailVerifiedAt: users.emailVerifiedAt,
          avatarUrl: users.avatarUrl
        });

      return updatedUser ?? null;
    });

    if (!verified) {
      return reply.status(400).send({
        error: "Verification link is invalid or expired",
        code: "INVALID_VERIFICATION_TOKEN"
      });
    }

    return reply.status(200).send({
      verified: true,
      user: toUserSummary(verified)
    });
  };

  app.post("/api/v1/auth/verify-email", { schema: { tags: ["Auth"] } }, async (request, reply) => {
    const parsed = VerifyEmailRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Invalid verification token", code: "VALIDATION_ERROR" });
    }
    return handleVerifyEmail(parsed.data.token, reply);
  });

  app.get("/api/v1/auth/verify-email", { schema: { tags: ["Auth"] } }, async (request, reply) => {
    const token = (request.query as { token?: string }).token ?? "";
    if (token.trim().length < 16) {
      return reply.status(400).send({ error: "Invalid verification token", code: "VALIDATION_ERROR" });
    }
    return handleVerifyEmail(token, reply);
  });

  app.post(
    "/api/v1/auth/resend-verification",
    { schema: { tags: ["Auth"], summary: "Resend verification email" } },
    async (request, reply) => {
      if (!deps.dbHandle) {
        return reply.status(503).send({ error: "Database is not configured", code: "DB_UNAVAILABLE" });
      }
      const parsed = ResendVerificationRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Valid email required", code: "VALIDATION_ERROR" });
      }
      const emailNorm = parsed.data.email.trim().toLowerCase();
      const rawToken = crypto.randomBytes(32).toString("hex");
      const verificationUrl = `${getAppBaseUrl()}/verify-email?token=${rawToken}`;

      const info = await withSystemScope(deps.dbHandle.db, async (tx) => {
        const [user] = await tx.select().from(users).where(eq(users.email, emailNorm)).limit(1);
        if (!user || user.emailVerifiedAt !== null) {
          return null;
        }
        const [membership] = await tx
          .select({ shopName: shops.name })
          .from(shopMemberships)
          .innerJoin(shops, eq(shops.id, shopMemberships.shopId))
          .where(eq(shopMemberships.userId, user.id))
          .limit(1);

        await tx.insert(emailVerificationTokens).values({
          userId: user.id,
          email: emailNorm,
          tokenHash: hashTokenSha256(rawToken),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
        });

        return {
          fullName: user.name,
          shopName: membership?.shopName ?? "Your Shop"
        };
      });

      if (!info) {
        return reply.status(200).send({ ok: true, sent: false });
      }

      const sent = await sendVerificationEmail({
        toEmail: emailNorm,
        fullName: info.fullName,
        shopName: info.shopName,
        verificationUrl
      });

      return reply.status(200).send({
        ok: true,
        sent: sent.sent
      });
    }
  );

  app.get(
    "/api/v1/auth/me",
    { schema: { tags: ["Auth"], summary: "Fetch current user and shop session metadata" } },
    async (request, reply) => {
      const auth = await requireShopAuth(request, reply, deps.dbHandle);
      if (!auth || !deps.dbHandle) {
        return;
      }

      const payload = await withSystemScope(deps.dbHandle.db, async (tx) => {
        const [shopRow] = await tx.select().from(shops).where(eq(shops.id, auth.shopId)).limit(1);
        if (!shopRow) return null;
        let userRow = null;
        if (auth.userId) {
          const [u] = await tx.select().from(users).where(eq(users.id, auth.userId)).limit(1);
          userRow = u ?? null;
        }
        return { shopRow, userRow };
      });

      if (!payload) {
        return reply.status(404).send({ error: "Shop session not found", code: "SHOP_NOT_FOUND" });
      }

      return reply.status(200).send({
        shop: mapShopRowToSummary(payload.shopRow, { ownerEmail: payload.userRow?.email ?? null }),
        user: payload.userRow ? toUserSummary(payload.userRow, "OWNER") : null
      });
    }
  );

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

      const { token, expiresAt } = signAuthToken(shop.id, undefined, {
        ...(shop.ownerUserId ? { userId: shop.ownerUserId } : {})
      });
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
            isOnboarded: shops.isOnboarded,
            slug: shops.slug,
            customDomain: shops.customDomain,
            timezone: shops.timezone,
            coldStart: shops.coldStart,
            gallaResetMode: shops.gallaResetMode,
            gallaCustomResetPaise: shops.gallaCustomResetPaise,
            gallaMinThresholdPaise: shops.gallaMinThresholdPaise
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
        summary: "Revoke DB session (when sessionId exists) and acknowledge logout"
      }
    },
    async (request, reply) => {
      const authHeader = request.headers.authorization;
      const match = typeof authHeader === "string" ? /^Bearer\s+(.+)$/i.exec(authHeader.trim()) : null;
      const claims = match?.[1] ? verifyAuthToken(match[1].trim()) : null;
      if (deps.dbHandle && claims?.sessionId) {
        await withSystemScope(deps.dbHandle.db, async (tx) => {
          await tx
            .update(sessions)
            .set({ revokedAt: new Date() })
            .where(eq(sessions.id, claims.sessionId!));
        });
      }
      return reply.status(200).send({
        ok: true,
        loggedOut: true
      });
    }
  );
}
