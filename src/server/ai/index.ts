import "server-only";

import { z } from "zod";

import { getServerEnv, type AiProviderName, type ServerEnv } from "@/lib/env";

import { GeminiProvider } from "./gemini";
import { toProviderJsonSchema } from "./json-schema";
import { MockProvider } from "./mock";
import { OpenAiProvider } from "./openai";
import { AiProviderError, type AiProvider, type AiUsage } from "./types";

export { AiProviderError } from "./types";
export type { AiProvider, AiUsage } from "./types";

const TRANSIENT_RETRY_DELAY_MS = 1500;
const DEFAULT_TIMEOUT_MS = 60_000; // Gemini 3.x qualification measured at ~24 s live; 30 s was too tight

/** Build a provider from server env. Keys never leave the server. */
export function createProvider(name: AiProviderName, env: ServerEnv = getServerEnv()): AiProvider {
  switch (name) {
    case "openai":
      if (!env.OPENAI_API_KEY) throw new AiProviderError("openai", "not_configured", "OPENAI_API_KEY is not set");
      return new OpenAiProvider(env.OPENAI_API_KEY, env.OPENAI_MODEL);
    case "gemini":
      if (!env.GEMINI_API_KEY) throw new AiProviderError("gemini", "not_configured", "GEMINI_API_KEY is not set");
      return new GeminiProvider(env.GEMINI_API_KEY, env.GEMINI_MODEL);
    case "mock":
      if (env.NODE_ENV === "production") throw new AiProviderError("mock", "not_configured", "The mock provider is disabled in production");
      return new MockProvider();
    case "anthropic":
      throw new AiProviderError("anthropic", "not_configured", "The Anthropic provider is not implemented yet; use openai or gemini");
  }
}

/** Providers whose credentials are present (for UI pickers). */
export function availableProviders(env: ServerEnv = getServerEnv()): AiProviderName[] {
  const out: AiProviderName[] = [];
  if (env.OPENAI_API_KEY) out.push("openai");
  if (env.GEMINI_API_KEY) out.push("gemini");
  if (env.NODE_ENV !== "production" && (env.AI_PROVIDER === "mock" || env.AI_FALLBACK_PROVIDER === "mock")) out.push("mock");
  return out;
}

export type StructuredResult<T> = {
  data: T;
  provider: AiProviderName;
  model: string;
  usage: AiUsage;
  latencyMs: number;
  attempts: number;
};

type StructuredOptions<S extends z.ZodType> = {
  task: string;
  system: string;
  prompt: string;
  schemaName: string;
  /** Schema sent to the provider (shape). */
  providerSchema: z.ZodType;
  /** Schema the result must pass (shape + business rules). */
  schema: S;
  input?: unknown;
  maxOutputTokens?: number;
  /** Pause before retrying a transient provider error (tests pass 0). */
  retryDelayMs?: number;
  /** Explicit provider(s) to use instead of AI_PROVIDER (+ AI_FALLBACK_PROVIDER). For tests: pass instances. */
  providers?: AiProvider[];
  preferredProvider?: AiProviderName;
};

function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function resolveProviders(opts: { providers?: AiProvider[]; preferredProvider?: AiProviderName }): AiProvider[] {
  if (opts.providers?.length) return opts.providers;
  const env = getServerEnv();
  const names = [opts.preferredProvider ?? env.AI_PROVIDER, env.AI_FALLBACK_PROVIDER].filter((n, i, all): n is AiProviderName => !!n && all.indexOf(n) === i);
  const providers: AiProvider[] = [];
  let firstError: unknown;
  for (const name of names) {
    try {
      providers.push(createProvider(name, env));
    } catch (error) {
      firstError ??= error;
    }
  }
  if (!providers.length) throw firstError;
  return providers;
}

/**
 * Ask an AI provider for JSON matching a schema, then VALIDATE it.
 * - Timeout per call (AI_TIMEOUT_MS, default 60s).
 * - Invalid JSON/schema → one repair attempt with the validation errors.
 * - Transient errors (429, 5xx, network) → one retry on the same provider after a short pause
 *   (seen live: Gemini answered a single 503 "overloaded"), then the next provider, if configured.
 * - Timeouts go straight to the next provider (the full timeout was already spent).
 * - Logs provider, model, latency and token usage (never prompts or keys).
 */
export async function generateStructured<S extends z.ZodType>(opts: StructuredOptions<S>): Promise<StructuredResult<z.output<S>>> {
  const timeoutMs = getServerEnv().AI_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS;
  const jsonSchema = toProviderJsonSchema(opts.providerSchema);
  const providers = resolveProviders(opts);
  let lastError: unknown;
  let attempts = 0;

  for (const provider of providers) {
    let prompt = opts.prompt;
    let transientRetried = false;
    for (let repair = 0; repair < 2; repair++) {
      attempts++;
      const started = performance.now();
      try {
        const result = await provider.complete({
          task: opts.task,
          system: opts.system,
          prompt,
          jsonSchema,
          schemaName: opts.schemaName,
          maxOutputTokens: opts.maxOutputTokens ?? 2000,
          signal: AbortSignal.timeout(timeoutMs),
          input: opts.input,
        });
        const latencyMs = Math.round(performance.now() - started);
        let parsed: unknown;
        try {
          parsed = parseJson(result.text);
        } catch {
          throw new AiProviderError(provider.name, "invalid_output", "Response was not valid JSON");
        }
        const validated = opts.schema.safeParse(parsed);
        if (!validated.success) {
          const issues = validated.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
          throw new AiProviderError(provider.name, "invalid_output", `Response failed validation: ${issues.slice(0, 500)}`);
        }
        log({ task: opts.task, provider: provider.name, model: result.model, latencyMs, usage: result.usage, outcome: "ok", attempts });
        return { data: validated.data, provider: provider.name, model: result.model, usage: result.usage, latencyMs, attempts };
      } catch (error) {
        lastError = error;
        const err = error instanceof AiProviderError ? error : new AiProviderError(provider.name, "unavailable", String(error));
        log({ task: opts.task, provider: provider.name, model: provider.model, latencyMs: Math.round(performance.now() - started), outcome: err.kind, attempts });
        if (err.kind === "invalid_output" && repair === 0) {
          prompt = `${opts.prompt}\n\nYour previous answer was rejected: ${err.message}. Return JSON that satisfies every rule.`;
          continue;
        }
        if (!err.retryable) throw err; // auth, refusal, bad request: don't hide it behind a fallback
        if (!transientRetried && (err.kind === "unavailable" || err.kind === "rate_limit")) {
          transientRetried = true;
          await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? TRANSIENT_RETRY_DELAY_MS));
          repair--; // a transient retry doesn't use up the repair attempt
          continue;
        }
        break; // outage persists → try the next provider
      }
    }
  }
  throw lastError;
}

function log(entry: Record<string, unknown>) {
  console.info(JSON.stringify({ event: "ai_call", ...entry }));
}
