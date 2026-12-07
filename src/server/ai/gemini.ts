import "server-only";

import { postJson } from "./http";
import { AiProviderError, type AiProvider, type CompletionRequest, type CompletionResult, type FetchLike } from "./types";

/** Configurable via GEMINI_MODEL; verify the current model list at ai.google.dev. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash";

type GenerateContentResponse = {
  modelVersion?: string;
  promptFeedback?: { blockReason?: string };
  candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
};

/** Google Gemini generateContent with JSON Schema structured output. */
export class GeminiProvider implements AiProvider {
  readonly name = "gemini" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string = DEFAULT_GEMINI_MODEL,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const data = (await postJson(
      "gemini",
      this.fetchImpl,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      { "x-goog-api-key": this.apiKey },
      {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts: [{ text: req.prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: req.jsonSchema,
          maxOutputTokens: req.maxOutputTokens,
        },
      },
      req.signal,
    )) as GenerateContentResponse;

    if (data.promptFeedback?.blockReason) {
      throw new AiProviderError("gemini", "refusal", `Gemini blocked the request: ${data.promptFeedback.blockReason}`);
    }
    const candidate = data.candidates?.[0];
    if (candidate?.finishReason === "MAX_TOKENS") throw new AiProviderError("gemini", "incomplete", "Gemini response was cut off (max tokens reached)");
    if (candidate?.finishReason && !["STOP", "FINISH_REASON_UNSPECIFIED"].includes(candidate.finishReason)) {
      throw new AiProviderError("gemini", "refusal", `Gemini stopped early: ${candidate.finishReason}`);
    }
    const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (!text) throw new AiProviderError("gemini", "invalid_output", "Gemini returned no content");

    return {
      text,
      model: data.modelVersion ?? this.model,
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount ?? null,
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? null,
        totalTokens: data.usageMetadata?.totalTokenCount ?? null,
      },
    };
  }
}
