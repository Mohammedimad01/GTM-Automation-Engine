import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Owner session: a stateless, HMAC-signed cookie. No dependencies, no
 * framework imports, so it works in proxy.ts, route handlers and tests.
 *
 *   value = "v1.<expiresAtMs>.<base64url(HMAC-SHA256(secret, "owner.v1.<expiresAtMs>"))>"
 *
 * Changing AUTH_SECRET invalidates every session (the "sign out everywhere" switch).
 */

export const OWNER_COOKIE = "gtm_owner";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const sign = (secret: string, expiresAt: number) => createHmac("sha256", secret).update(`owner.v1.${expiresAt}`).digest("base64url");

export function createSessionToken(secret: string, now = Date.now()): { value: string; expiresAt: number } {
  const expiresAt = now + SESSION_TTL_MS;
  return { value: `v1.${expiresAt}.${sign(secret, expiresAt)}`, expiresAt };
}

export function verifySessionToken(secret: string | undefined, token: string | undefined, nowMs?: number): boolean {
  if (!secret || !token) return false;
  const match = /^v1\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const now = nowMs ?? Date.now(); // read the clock only when there is a well-formed token to check
  const expiresAt = Number(match[1]);
  if (!(expiresAt > now) || expiresAt > now + SESSION_TTL_MS + 60_000) return false;
  const expected = Buffer.from(sign(secret, expiresAt));
  const given = Buffer.from(match[2]);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Constant-time password check (hashing first equalizes lengths). */
export function passwordMatches(expected: string | undefined, given: string): boolean {
  if (!expected) return false;
  const a = createHmac("sha256", "gtm-password-compare").update(expected).digest();
  const b = createHmac("sha256", "gtm-password-compare").update(given).digest();
  return timingSafeEqual(a, b);
}

export type AuthMode = "owner_login" | "open_dev" | "read_only";

/**
 * - owner_login: OWNER_PASSWORD + AUTH_SECRET set → visitors read, the owner signs in to write.
 * - open_dev:    neither set and NOT production → everyone is the owner (local development, tests).
 * - read_only:   production without credentials → nobody can write (fail closed).
 */
export function authMode(env: { NODE_ENV?: string; OWNER_PASSWORD?: string; AUTH_SECRET?: string }): AuthMode {
  if (env.OWNER_PASSWORD && env.AUTH_SECRET) return "owner_login";
  if (env.NODE_ENV !== "production" && !env.OWNER_PASSWORD && !env.AUTH_SECRET) return "open_dev";
  return "read_only";
}

export function isOwnerRequest(env: { NODE_ENV?: string; OWNER_PASSWORD?: string; AUTH_SECRET?: string }, cookieValue: string | undefined): boolean {
  const mode = authMode(env);
  if (mode === "open_dev") return true;
  if (mode === "read_only") return false;
  return verifySessionToken(env.AUTH_SECRET, cookieValue);
}

/* ---------------------------------------------------------------- */
/* Access policy (used by proxy.ts and handle())                    */
/* ---------------------------------------------------------------- */

/** n8n endpoints authenticate with their own shared secret / per-run token. */
const SELF_AUTHENTICATED_API = [/^\/api\/automation\//, /^\/api\/auth\//, /^\/api\/health$/];
/** Read endpoints that call paid/external APIs or expose account details: owner only. */
const OWNER_ONLY_READS = [/^\/api\/enrichments\/clay(\/|$)/, /^\/api\/integrations\//];
/** Pages that show account settings: owner only (visitors are sent to /login). */
const OWNER_ONLY_PAGES = [/^\/settings(\/|$)/];

export type AccessDecision = "allow" | "owner_required" | "login_redirect";

export function accessDecision(method: string, pathname: string, owner: boolean): AccessDecision {
  if (owner) return "allow";
  if (pathname.startsWith("/api/")) {
    if (SELF_AUTHENTICATED_API.some((r) => r.test(pathname))) return "allow";
    const read = method === "GET" || method === "HEAD" || method === "OPTIONS";
    if (!read) return "owner_required";
    return OWNER_ONLY_READS.some((r) => r.test(pathname)) ? "owner_required" : "allow";
  }
  return OWNER_ONLY_PAGES.some((r) => r.test(pathname)) ? "login_redirect" : "allow";
}

/** Same-origin check for state-changing requests (defence in depth on top of SameSite=Lax). */
export function isCrossSiteWrite(method: string, origin: string | null, host: string | null): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  if (!origin) return false; // non-browser clients (curl, n8n) send no Origin; they still need credentials
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

/* ---------------------------------------------------------------- */
/* Login rate limiting (per server instance)                        */
/* ---------------------------------------------------------------- */

const attempts = new Map<string, { count: number; resetAt: number }>();
export const LOGIN_MAX_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Returns seconds to wait when the key is over the limit, else 0 (and counts the attempt). */
export function consumeLoginAttempt(key: string, now = Date.now()): number {
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.resetAt <= now) attempts.delete(k);
    return 0;
  }
  entry.count++;
  return entry.count > LOGIN_MAX_ATTEMPTS ? Math.ceil((entry.resetAt - now) / 1000) : 0;
}

export function resetLoginAttempts(key: string) {
  attempts.delete(key);
}
