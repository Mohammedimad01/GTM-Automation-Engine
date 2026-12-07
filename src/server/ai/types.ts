import type { AiProviderName } from "@/lib/env";

export type AiUsage = { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null };

/** One structured-output request, provider-agnostic. */
export type CompletionRequest = {
  /** Short task name for logs and the mock provider, e.g. "lead_qualification". */
  task: string;
  system: string;
  prompt: string;
  /** JSON Schema the model must follow (already adapted for providers). */
  jsonSchema: Record<string, unknown>;
  schemaName: string;
  maxOutputTokens: number;
  signal: AbortSignal;
  /** The structured input behind `prompt`. Only the offline mock provider reads it. */
  input?: unknown;
};

export type CompletionResult = { text: string; usage: AiUsage; model: string };

export interface AiProvider {
  readonly name: AiProviderName;
  readonly model: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

export type AiErrorKind =
  | "not_configured"
  | "auth"
  | "rate_limit"
  | "unavailable"
  | "timeout"
  | "bad_request"
  | "refusal"
  | "incomplete"
  | "invalid_output";

/** Provider failure with a category the app can act on (retry, fall back, or show). */
export class AiProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "AiProviderError";
  }

  /** Worth trying again or falling back to another provider. */
  get retryable(): boolean {
    return this.kind === "rate_limit" || this.kind === "unavailable" || this.kind === "timeout";
  }
}

export type FetchLike = typeof fetch;
