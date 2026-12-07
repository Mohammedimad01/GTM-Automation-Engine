import "server-only";

import { postJson } from "./http";
import { AiProviderError, type AiProvider, type CompletionRequest, type CompletionResult, type FetchLike } from "./types";

/** Configurable via OPENAI_MODEL; verify the current model list at platform.openai.com. */
export const DEFAULT_OPENAI_MODEL = "gpt-5.6";
export const OPENAI_REASONING_HEADROOM_TOKENS = 4096;

type ChatCompletion = {
  model?: string;
  choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};

/** OpenAI Chat Completions with Structured Outputs (response_format json_schema, strict). */
export class OpenAiProvider implements AiProvider {
  readonly name = "openai" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string = DEFAULT_OPENAI_MODEL,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const data = (await postJson(
      "openai",
      this.fetchImpl,
      "https://api.openai.com/v1/chat/completions",
      { Authorization: `Bearer ${this.apiKey}` },
      {
        model: this.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
        response_format: { type: "json_schema", json_schema: { name: req.schemaName, schema: req.jsonSchema, strict: true } },
        // Reasoning models count reasoning tokens against this limit; give them room so the JSON is never cut off.
        max_completion_tokens: req.maxOutputTokens + OPENAI_REASONING_HEADROOM_TOKENS,
      },
      req.signal,
    )) as ChatCompletion;

    const choice = data.choices?.[0];
    if (choice?.message?.refusal) throw new AiProviderError("openai", "refusal", `OpenAI refused: ${choice.message.refusal.slice(0, 200)}`);
    if (choice?.finish_reason === "length") throw new AiProviderError("openai", "incomplete", "OpenAI response was cut off (max tokens reached)");
    const text = choice?.message?.content;
    if (!text) throw new AiProviderError("openai", "invalid_output", "OpenAI returned no content");

    return {
      text,
      model: data.model ?? this.model,
      usage: {
        inputTokens: data.usage?.prompt_tokens ?? null,
        outputTokens: data.usage?.completion_tokens ?? null,
        totalTokens: data.usage?.total_tokens ?? null,
      },
    };
  }
}
