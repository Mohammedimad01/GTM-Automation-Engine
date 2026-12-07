import "server-only";

import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { z } from "zod";

import { fieldErrors } from "@/lib/validation/common";
import { redactSecrets } from "@/lib/redact";

import { AiProviderError } from "./ai/types";
import { AppError, fromDatabaseError, ValidationError } from "./errors";

/** AI failures → clear HTTP errors (the provider name is shown, never keys or prompts). */
function fromAiError(error: AiProviderError): AppError {
  const p = error.provider;
  switch (error.kind) {
    case "not_configured":
      return new AppError(503, "ai_not_configured", `AI provider "${p}" is not configured: ${error.message}`);
    case "auth":
      return new AppError(502, "ai_auth", `The ${p} API rejected the credentials. Check the API key.`);
    case "rate_limit":
      return new AppError(503, "ai_rate_limited", `The ${p} API is rate-limiting requests. Try again shortly.`);
    case "timeout":
      return new AppError(504, "ai_timeout", `The ${p} API did not respond in time. Try again.`);
    case "unavailable":
      return new AppError(503, "ai_unavailable", `The ${p} API is unavailable. Try again shortly.`);
    default:
      return new AppError(502, "ai_error", `The AI response could not be used (${error.kind}): ${error.message}`);
  }
}

/**
 * Response envelope used by every API route:
 *   success → { data, ...extra }
 *   failure → { error: { code, message, fields? } }
 */
export function ok<T>(data: T, init?: ResponseInit & { extra?: Record<string, unknown> }) {
  const { extra, ...rest } = init ?? {};
  return NextResponse.json({ data, ...extra }, rest);
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Some fields are invalid", fields: fieldErrors(error) } },
      { status: 400 },
    );
  }

  const appError = error instanceof AppError ? error : error instanceof AiProviderError ? fromAiError(error) : fromDatabaseError(error);
  if (appError) {
    return NextResponse.json(
      { error: { code: appError.code, message: appError.message, fields: appError.fields } },
      { status: appError.status },
    );
  }

  // Unexpected: log the real cause on the server (redacted), return a reference to the client.
  const ref = crypto.randomUUID().slice(0, 8);
  const message = error instanceof Error ? `${error.message}${error.cause instanceof Error ? ` (cause: ${error.cause.message})` : ""}` : String(error);
  console.error(`[api] unexpected error ref=${ref}: ${redactSecrets(message)}`);
  return NextResponse.json(
    { error: { code: "internal_error", message: `Something went wrong on our side (ref ${ref}). Please try again.` } },
    { status: 500 },
  );
}

/** Wrap a route handler so every thrown error becomes a consistent JSON response. */
export function handle<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (error) {
      // Let Next.js handle its own control-flow signals (prerender bail-out from
      // connection(), notFound(), redirect()…) instead of turning them into a 500.
      unstable_rethrow(error);
      return errorResponse(error);
    }
  };
}

/** Parse a JSON body and validate it. Malformed JSON → 400, schema errors → 400 with field messages. */
export async function readJson<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new AppError(400, "invalid_json", "Request body must be valid JSON");
  }
  return schema.parse(body);
}

/** Like readJson, but an empty body is treated as {} (for endpoints whose body is optional). */
export async function readOptionalJson<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  const text = await request.text();
  let body: unknown = {};
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new AppError(400, "invalid_json", "Request body must be valid JSON");
    }
  }
  return schema.parse(body);
}

/** Validate a route id; a malformed id is simply "not found" (no DB round-trip, no 500). */
export function parseId(id: string, what: string): string {
  const result = z.uuid().safeParse(id);
  if (!result.success) throw new AppError(404, "not_found", `${what} not found`);
  return result.data;
}

export function searchParamsObject(params: URLSearchParams): Record<string, string> {
  return Object.fromEntries(params.entries());
}

export { ValidationError };
