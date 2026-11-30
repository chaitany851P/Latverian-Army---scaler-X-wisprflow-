import crypto from "node:crypto";
import { assertValidUuid, sessions, withSystemScope, type DbHandle } from "@voicekhata/db";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";

const DEV_FALLBACK_AUTH_SECRET = "local_dev_voicekhata_hmac_secret_change_in_prod";
const DEFAULT_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AuthTokenPayload {
  v: 1;
  shopId: string;
  userId?: string;
  sessionId?: string;
  iat: number;
  exp: number;
}

let warnedMissingAuthSecret = false;

function getAuthSecret(): string {
  const configured = process.env["AUTH_TOKEN_SECRET"]?.trim();
  if (configured !== undefined && configured.length > 0) {
    if (configured.length < 16) {
      throw new Error("AUTH_TOKEN_SECRET must be at least 16 characters long");
    }
    return configured;
  }
  if (process.env["NODE_ENV"] === "production") {
    throw new Error("AUTH_TOKEN_SECRET must be configured with at least 16 characters in production");
  }
  if (!warnedMissingAuthSecret) {
    warnedMissingAuthSecret = true;
    console.warn(
      "[auth] AUTH_TOKEN_SECRET is unset; using local development fallback secret (never use in production)"
    );
  }
  return DEV_FALLBACK_AUTH_SECRET;
}

export function normalizePhone(phone: string): string {
  return phone.trim().replace(/[\s-]+/g, "");
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(pin, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  let salt: string;
  let hashHex: string;

  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) {
      return false;
    }
    salt = parts[1] ?? "";
    hashHex = parts[2] ?? "";
  } else if (storedHash.includes(":")) {
    const parts = storedHash.split(":");
    if (parts.length !== 2) {
      return false;
    }
    salt = parts[0] ?? "";
    hashHex = parts[1] ?? "";
  } else {
    return false;
  }

  if (!salt || !hashHex || hashHex.length % 2 !== 0) {
    return false;
  }

  try {
    const expected = Buffer.from(hashHex, "hex");
    if (expected.length === 0) {
      return false;
    }
    const actual = crypto.scryptSync(pin, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function hashTokenSha256(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function signAuthToken(
  shopId: string,
  ttlSeconds = DEFAULT_TOKEN_TTL_SECONDS,
  extra: { userId?: string; sessionId?: string } = {}
): { token: string; expiresAt: string } {
  const validShopId = assertValidUuid(shopId, "shopId");
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + Math.max(60, Math.floor(ttlSeconds));
  const payload: AuthTokenPayload = {
    v: 1,
    shopId: validShopId,
    ...(extra.userId ? { userId: assertValidUuid(extra.userId, "userId") } : {}),
    ...(extra.sessionId ? { sessionId: assertValidUuid(extra.sessionId, "sessionId") } : {}),
    iat: nowSec,
    exp: expSec
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = crypto
    .createHmac("sha256", getAuthSecret())
    .update(payloadB64)
    .digest("base64url");
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: new Date(expSec * 1000).toISOString()
  };
}

export function verifyAuthToken(
  token: string
): { shopId: string; userId?: string; sessionId?: string; exp: number } | null {
  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const payloadB64 = parts[0] ?? "";
  const sigB64 = parts[1] ?? "";
  if (!payloadB64 || !sigB64) {
    return null;
  }

  try {
    const expectedSig = crypto
      .createHmac("sha256", getAuthSecret())
      .update(payloadB64)
      .digest();
    const actualSig = Buffer.from(sigB64, "base64url");
    if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Partial<AuthTokenPayload>;
    if (
      decoded.v !== 1 ||
      typeof decoded.shopId !== "string" ||
      !UUID_REGEX.test(decoded.shopId) ||
      typeof decoded.exp !== "number"
    ) {
      return null;
    }
    if (decoded.userId && !UUID_REGEX.test(decoded.userId)) {
      return null;
    }
    if (decoded.sessionId && !UUID_REGEX.test(decoded.sessionId)) {
      return null;
    }
    if (decoded.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      shopId: decoded.shopId,
      ...(decoded.userId ? { userId: decoded.userId } : {}),
      ...(decoded.sessionId ? { sessionId: decoded.sessionId } : {}),
      exp: decoded.exp
    };
  } catch {
    return null;
  }
}

export async function verifyActiveBearerToken(
  authHeader: string | undefined,
  dbHandle: DbHandle
): Promise<{ shopId: string; userId?: string; sessionId?: string } | { errorCode: "UNAUTHORIZED" | "SESSION_REVOKED"; message: string }> {
  if (!authHeader) {
    return { errorCode: "UNAUTHORIZED", message: "Missing Authorization Bearer token" };
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const token = match?.[1]?.trim();
  if (!token) {
    return { errorCode: "UNAUTHORIZED", message: "Invalid Authorization header" };
  }
  const verified = verifyAuthToken(token);
  if (!verified) {
    return { errorCode: "UNAUTHORIZED", message: "Invalid or expired authentication token" };
  }
  if (verified.sessionId) {
    const activeSession = await withSystemScope(dbHandle.db, async (tx) => {
      const [row] = await tx
        .select({
          id: sessions.id,
          revokedAt: sessions.revokedAt,
          expiresAt: sessions.expiresAt,
          activeShopId: sessions.activeShopId
        })
        .from(sessions)
        .where(eq(sessions.id, verified.sessionId!))
        .limit(1);
      return row ?? null;
    });

    if (
      !activeSession ||
      activeSession.revokedAt !== null ||
      activeSession.expiresAt.getTime() <= Date.now() ||
      activeSession.activeShopId !== verified.shopId
    ) {
      return { errorCode: "SESSION_REVOKED", message: "Session has expired or been revoked" };
    }
  }

  return {
    shopId: verified.shopId,
    ...(verified.userId ? { userId: verified.userId } : {}),
    ...(verified.sessionId ? { sessionId: verified.sessionId } : {})
  };
}

export async function requireShopAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  dbHandle: DbHandle | null
): Promise<{ shopId: string; userId?: string; sessionId?: string } | null> {
  if (dbHandle === null) {
    await reply.status(503).send({
      error: "Database is not configured",
      code: "DB_UNAVAILABLE"
    });
    return null;
  }

  const verified = await verifyActiveBearerToken(request.headers.authorization, dbHandle);
  if ("errorCode" in verified) {
    await reply.status(401).send({
      error: verified.message,
      code: verified.errorCode
    });
    return null;
  }

  return verified;
}
