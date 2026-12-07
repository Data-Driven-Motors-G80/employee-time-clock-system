import crypto from "crypto";
import { Request, Response, NextFunction } from "express";

const COOKIE_NAME = "manager_session";

function getSecret(): string {
  const secret = process.env.MANAGER_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("MANAGER_SESSION_SECRET must contain at least 32 characters.");
  }
  return secret;
}

function sha256(value: string): Buffer {
  return crypto.createHash("sha256").update(value).digest();
}

/** Constant-time string comparison (hashes first so lengths never leak). */
function safeEqual(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

export function isValidManagerPasscode(passcode: string): boolean {
  if (!passcode || typeof passcode !== "string") return false;
  const envPasscode = process.env.MANAGER_PASSCODE;
  // Fail closed until a manager passcode is configured.
  if (!envPasscode) return false;
  return safeEqual(passcode, envPasscode);
}

/**
 * Keyed hash (HMAC-SHA256) of an employee passcode. The key is derived from
 * MANAGER_SESSION_SECRET and never stored in the database, so a leaked
 * database alone does not reveal passcodes. Deterministic on purpose so the
 * kiosk can look an employee up by passcode and enforce uniqueness.
 * Rotating the secret invalidates every stored passcode hash.
 */
export function hashEmployeePasscode(passcode: string): string {
  return crypto.createHmac("sha256", getSecret()).update(`employee-passcode:${passcode}`).digest("hex");
}

export function extractToken(req: Request): string | undefined {
  // 1. Authorization header: "Bearer <token>"
  const authHeader = req.headers["authorization"] || req.headers["Authorization"];
  if (typeof authHeader === "string") {
    const parts = authHeader.split(" ");
    if (parts.length === 2 && parts[0].toLowerCase() === "bearer") {
      return parts[1];
    }
    return authHeader;
  }
  // 2. Custom header: "x-manager-token"
  const customHeader = req.headers["x-manager-token"];
  if (typeof customHeader === "string") {
    return customHeader;
  }
  // 3. Cookie: "manager_session"
  const cookieToken = req.cookies?.[COOKIE_NAME];
  if (typeof cookieToken === "string") {
    return cookieToken;
  }
  return undefined;
}

export function createSessionToken(): string {
  const secret = getSecret();
  const timestamp = Date.now().toString();
  const payload = `manager:${timestamp}`;
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

export function verifySessionToken(token?: string): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [payload, signature] = parts;
  const [role, timestampStr] = payload.split(":");
  if (role !== "manager" || !timestampStr) return false;

  const timestamp = parseInt(timestampStr, 10);
  if (isNaN(timestamp)) return false;

  // Check expiration: 30 days
  const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
  if (Date.now() - timestamp > maxAgeMs) return false;

  const expectedSig = crypto.createHmac("sha256", getSecret()).update(payload).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig));
  } catch {
    return false;
  }
}

export function requireManagerAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!verifySessionToken(token)) {
    return res.status(401).json({ error: "Unauthorized. Manager login required." });
  }
  next();
}

export { COOKIE_NAME };
