import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { getServerEnv } from "@/lib/env";

import { AppError } from "../errors";

/** Constant-time comparison (avoids leaking secrets through response timing). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/** n8n → app calls that START a run authenticate with the shared N8N_WEBHOOK_SECRET. */
export function requireSharedSecret(request: Request): void {
  const secret = getServerEnv().N8N_WEBHOOK_SECRET;
  if (!secret) throw new AppError(503, "automation_not_configured", "Automation is not configured (N8N_WEBHOOK_SECRET is not set)");
  const token = bearerToken(request);
  if (!token || !safeEqual(token, secret)) throw new AppError(401, "unauthorized", "Invalid or missing automation credentials");
}

/** Per-run token: random, returned once, stored only as a SHA-256 hash. */
export function newRunToken(): { token: string; hash: string } {
  const token = `run_${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
