import "server-only";

import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { z } from "zod";

import { fieldErrors } from "@/lib/validation/common";
import { redactSecrets } from "@/lib/redact";

import { AppError, fromDatabaseError, ValidationError } from "./errors";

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

  const appError = error instanceof AppError ? error : fromDatabaseError(error);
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
