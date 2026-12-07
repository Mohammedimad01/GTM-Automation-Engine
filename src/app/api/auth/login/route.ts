import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { authMode, consumeLoginAttempt, createSessionToken, OWNER_COOKIE, passwordMatches, resetLoginAttempts } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/env";
import { AppError } from "@/server/errors";
import { handle, ok, readJson } from "@/server/http";

const bodySchema = z.object({ password: z.string().min(1).max(200) }).strict();

/**
 * POST /api/auth/login  { password }
 * Owner sign-in. Sets an httpOnly, SameSite=Lax, signed session cookie (7 days).
 * Rate limited: 5 attempts per 15 minutes per client IP (per server instance), plus a fixed delay on failure.
 */
export const POST = handle(async (request: NextRequest) => {
  const env = getServerEnv();
  if (authMode(env) !== "owner_login") throw new AppError(503, "login_not_configured", "Owner sign-in is not configured (set OWNER_PASSWORD and AUTH_SECRET).");
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const wait = consumeLoginAttempt(`ip:${ip}`);
  if (wait) throw new AppError(429, "too_many_attempts", `Too many sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`);

  const { password } = await readJson(request, bodySchema);
  if (!passwordMatches(env.OWNER_PASSWORD, password)) {
    await new Promise((r) => setTimeout(r, 750));
    throw new AppError(401, "invalid_password", "Incorrect password");
  }
  resetLoginAttempts(`ip:${ip}`);
  const session = createSessionToken(env.AUTH_SECRET!);
  (await cookies()).set(OWNER_COOKIE, session.value, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(session.expiresAt),
  });
  return ok({ signedIn: true });
});
