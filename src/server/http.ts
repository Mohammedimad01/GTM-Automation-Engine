import "server-only";

import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { z } from "zod";

import { fieldErrors } from "@/lib/validation/common";
import { redactSecrets } from "@/lib/redact";

import { accessDecision } from "@/lib/auth/session";

import { AiProviderError } from "./ai/types";
import { isOwner, OwnerRequiredError } from "./auth";
import { ClayError } from "./clay/client";
import { HubSpotError } from "./hubspot/client";
import { AppError, fromDatabaseError, ValidationError } from "./errors";

/** Clay failures → clear HTTP errors (never includes the API key). */
function fromClayError(error: ClayError): AppError {
  switch (error.kind) {
    case "not_configured":
      return new AppError(503, "clay_not_configured", error.message);
    case "auth":
      return new AppError(502, "clay_auth", "Clay rejected the API key. Check that it is a Public API key for this workspace.");
    case "rate_limit":
      return new AppError(503, "clay_rate_limited", "Clay is rate-limiting requests. Try again in a minute.");
    case "timeout":
      return new AppError(504, "clay_timeout", "Clay did not respond in time. Try again.");
    case "validation":
      return new AppError(422, "clay_validation", error.message);
    default:
      return new AppError(503, "clay_unavailable", error.message);
  }
}

/** HubSpot failures → clear HTTP errors (never includes the token). */
function fromHubSpotError(error: HubSpotError): AppError {
  switch (error.kind) {
    case "not_configured":
      return new AppError(503, "hubspot_not_configured", "HubSpot is not configured. Set HUBSPOT_ACCESS_TOKEN on the server.");
    case "auth":
      return new AppError(502, "hubspot_auth", `${error.message} Create a new private app token and update HUBSPOT_ACCESS_TOKEN.`);
    case "missing_scopes":
      return new AppError(502, "hubspot_missing_scopes", `${error.message} Add them to the private app in HubSpot.`);
    case "rate_limit":
      return new AppError(503, "hubspot_rate_limited", error.message);
    case "timeout":
      return new AppError(504, "hubspot_timeout", "HubSpot did not respond in time. Retry; it will not create a duplicate.");
    case "validation":
      return new AppError(422, "hubspot_validation", error.message);
    case "conflict":
      return new AppError(409, "hubspot_conflict", error.message);
    case "not_found":
      return new AppError(404, "hubspot_not_found", error.message);
    default:
      return new AppError(503, "hubspot_unavailable", `${error.message} Retry later; it will not create a duplicate.`);
  }
}

/** AI failures → clear HTTP errors (the provider name is shown, never keys or prompts). */
function fromAiError(error: AiProviderError): AppError {
  const p = error.provider;
  switch (error.kind) {
    case "not_configured":
      return new AppError(503, "ai_not_configured", `AI provider "${p}" is not configured: ${error.message}`);
    case "auth":
      return new AppError(502, "ai_auth", `The ${p} API rejected the credentials. Check the API key.`);
    case "rate_limit":
      // A daily/plan quota (e.g. Gemini free tier: 20 requests/day) won't clear "shortly": say so.
      return /quota|billing/i.test(error.message)
        ? new AppError(503, "ai_quota_exceeded", `The ${p} API quota is exhausted (check the plan and billing for this API key). Try again after the quota resets or use another provider.`)
        : new AppError(503, "ai_rate_limited", `The ${p} API is rate-limiting requests. Try again shortly.`);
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

  const appError =
    error instanceof AppError
      ? error
      : error instanceof AiProviderError
        ? fromAiError(error)
        : error instanceof ClayError
          ? fromClayError(error)
          : error instanceof HubSpotError
            ? fromHubSpotError(error)
            : fromDatabaseError(error);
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
      // Authorization (defence in depth behind proxy.ts): visitors may only read.
      const request = args[0] instanceof Request ? args[0] : null;
      if (request && accessDecision(request.method, new URL(request.url).pathname, await isOwner()) !== "allow") {
        throw new OwnerRequiredError();
      }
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
