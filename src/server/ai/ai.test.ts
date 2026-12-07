// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { outreachAiSchema, outreachSchemaFor } from "@/lib/outreach";
import { categoryForScore, qualificationAiSchema } from "@/lib/qualification";

import { GEMINI_THINKING_HEADROOM_TOKENS, GeminiProvider, geminiThinkingConfig } from "./gemini";
import { generateStructured } from "./index";
import { toProviderJsonSchema } from "./json-schema";
import { MockProvider } from "./mock";
import { OPENAI_REASONING_HEADROOM_TOKENS, OpenAiProvider } from "./openai";
import { AiProviderError, type AiProvider, type CompletionRequest } from "./types";

// All keys and responses below are fake fixtures; no network calls are made.
const validQualification = {
  score: 72,
  summary: "Strong title match; industry matches; size unknown because employee count is missing.",
  criteria: [{ criterion: "Target industry", result: "match", evidence: 'Industry is "Software"', basis: "verified" }],
  missingInformation: ["Employee count"],
  recommendedAction: "Generate outreach and confirm company size on a call.",
};

const req = (overrides: Partial<CompletionRequest> = {}): CompletionRequest => ({
  task: "test",
  system: "sys",
  prompt: "prompt",
  jsonSchema: toProviderJsonSchema(qualificationAiSchema),
  schemaName: "lead_qualification",
  maxOutputTokens: 500,
  signal: AbortSignal.timeout(5000),
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("toProviderJsonSchema", () => {
  it("produces a strict-mode schema: all properties required, no extras, no length keywords", () => {
    const schema = toProviderJsonSchema(qualificationAiSchema) as {
      required: string[];
      additionalProperties: boolean;
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.required).toEqual(["score", "summary", "criteria", "missingInformation", "recommendedAction"]);
    expect(schema.additionalProperties).toBe(false);
    expect(JSON.stringify(schema)).not.toMatch(/maxLength|minLength|minimum|maximum|\$schema/);
    expect(schema.properties.criteria.items).toMatchObject({
      additionalProperties: false,
      required: ["criterion", "result", "evidence", "basis"],
    });
  });
});

describe("OpenAiProvider", () => {
  it("sends a strict json_schema request with the key in the Authorization header and parses usage", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      jsonResponse({
        model: "gpt-x",
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(validQualification) } }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }),
    );
    const result = await new OpenAiProvider("test-key", "gpt-x", fetchImpl).complete(req());
    const [url, init] = fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init!.body));
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "lead_qualification", strict: true } });
    expect(body.max_completion_tokens).toBe(500 + OPENAI_REASONING_HEADROOM_TOKENS); // reasoning tokens count against the limit
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 50, totalTokens: 150 });
  });

  it("maps refusals, truncation and HTTP errors (and redacts keys from messages)", async () => {
    const make = (body: unknown, status = 200) =>
      new OpenAiProvider("k", "m", (() => jsonResponse(body, status)) as unknown as typeof fetch);
    await expect(make({ choices: [{ message: { refusal: "no" } }] }).complete(req())).rejects.toMatchObject({ kind: "refusal" });
    await expect(make({ choices: [{ finish_reason: "length", message: { content: "{" } }] }).complete(req())).rejects.toMatchObject({
      kind: "incomplete",
    });
    await expect(make({}, 401).complete(req())).rejects.toMatchObject({ kind: "auth" });
    await expect(make({}, 429).complete(req())).rejects.toMatchObject({ kind: "rate_limit", retryable: true });
    await expect(make({}, 503).complete(req())).rejects.toMatchObject({ kind: "unavailable", retryable: true });
    const err = await make({ error: { message: "bad key sk-FAKEFAKEFAKE0000" } }, 401)
      .complete(req())
      .catch((e: Error) => e);
    expect((err as Error).message).not.toContain("FAKEFAKEFAKE0000");
  });

  it("reports a timeout when the request is aborted", async () => {
    const hang: typeof fetch = (_u, init) =>
      new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    await expect(new OpenAiProvider("k", "m", hang).complete(req({ signal: AbortSignal.timeout(20) }))).rejects.toMatchObject({
      kind: "timeout",
    });
  });
});

describe("GeminiProvider", () => {
  it("sends responseJsonSchema with the key in x-goog-api-key (not the URL) and parses usageMetadata", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      jsonResponse({
        modelVersion: "gemini-x",
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(validQualification) }] } }],
        usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 40, totalTokenCount: 120 },
      }),
    );
    const result = await new GeminiProvider("g-key", "gemini-x", fetchImpl).complete(req());
    const [url, init] = fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init!.body));
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
    expect((init!.headers as Record<string, string>)["x-goog-api-key"]).toBe("g-key");
    expect(String(url)).not.toContain("g-key");
    expect(body.generationConfig).toMatchObject({
      responseMimeType: "application/json",
      maxOutputTokens: 500 + GEMINI_THINKING_HEADROOM_TOKENS, // thinking tokens count against the limit
      thinkingConfig: { thinkingLevel: "low" },
    });
    expect(body.generationConfig.responseJsonSchema.type).toBe("object");
    expect(result).toMatchObject({ model: "gemini-x", usage: { inputTokens: 80, outputTokens: 40, totalTokens: 120 } });
  });

  it("maps blocked prompts and truncation", async () => {
    const make = (body: unknown) => new GeminiProvider("k", "m", (() => jsonResponse(body)) as unknown as typeof fetch);
    await expect(make({ promptFeedback: { blockReason: "SAFETY" } }).complete(req())).rejects.toMatchObject({ kind: "refusal" });
    await expect(
      make({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "{" }] } }] }).complete(req()),
    ).rejects.toMatchObject({ kind: "incomplete" });
  });
});

function fakeProvider(name: "openai" | "gemini", responses: (() => Promise<string>)[]): AiProvider & { calls: CompletionRequest[] } {
  const calls: CompletionRequest[] = [];
  return {
    name,
    model: `${name}-model`,
    calls,
    async complete(r) {
      calls.push(r);
      const next = responses.shift();
      if (!next) throw new Error("no more responses");
      return { text: await next(), model: `${name}-model`, usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } };
    },
  };
}

const base = {
  task: "lead_qualification",
  system: "s",
  prompt: "p",
  schemaName: "q",
  providerSchema: qualificationAiSchema,
  schema: qualificationAiSchema,
  retryDelayMs: 0,
};

describe("generateStructured", () => {
  it("returns validated data with provider, model and usage", async () => {
    const p = fakeProvider("openai", [async () => JSON.stringify(validQualification)]);
    const result = await generateStructured({ ...base, providers: [p] });
    expect(result).toMatchObject({ provider: "openai", model: "openai-model", attempts: 1, data: { score: 72 } });
  });

  it("retries once with the validation errors when the output is invalid, then succeeds", async () => {
    const p = fakeProvider("openai", [
      async () => JSON.stringify({ ...validQualification, score: 140 }),
      async () => "```json\n" + JSON.stringify(validQualification) + "\n```",
    ]);
    const result = await generateStructured({ ...base, providers: [p] });
    expect(result.attempts).toBe(2);
    expect(p.calls[1].prompt).toContain("previous answer was rejected");
  });

  it("never returns invalid output: two invalid answers → invalid_output error", async () => {
    const bad = async () => JSON.stringify({ score: "high" });
    const p = fakeProvider("openai", [bad, bad]);
    await expect(generateStructured({ ...base, providers: [p] })).rejects.toMatchObject({ kind: "invalid_output" });
  });

  it("retries a transient error once on the same provider, then succeeds", async () => {
    const flaky = fakeProvider("gemini", [async () => Promise.reject(new AiProviderError("gemini", "unavailable", "503 overloaded")), async () => JSON.stringify(validQualification)]);
    const result = await generateStructured({ ...base, providers: [flaky] });
    expect(result).toMatchObject({ provider: "gemini", attempts: 2 });
  });

  it("does not retry a timeout on the same provider (the full timeout was already spent)", async () => {
    const slow = fakeProvider("gemini", [async () => Promise.reject(new AiProviderError("gemini", "timeout", "timed out"))]);
    await expect(generateStructured({ ...base, providers: [slow] })).rejects.toMatchObject({ kind: "timeout" });
    expect(slow.calls).toHaveLength(1);
  });

  it("falls back to the next provider when the outage persists", async () => {
    const outage = async () => Promise.reject(new AiProviderError("openai", "unavailable", "503"));
    const down = fakeProvider("openai", [outage, outage]);
    const up = fakeProvider("gemini", [async () => JSON.stringify(validQualification)]);
    expect((await generateStructured({ ...base, providers: [down, up] })).provider).toBe("gemini");
    expect(down.calls).toHaveLength(2);
  });

  it("does not hide auth errors behind a fallback", async () => {
    const auth = fakeProvider("openai", [async () => Promise.reject(new AiProviderError("openai", "auth", "401"))]);
    const up = fakeProvider("gemini", [async () => JSON.stringify(validQualification)]);
    await expect(generateStructured({ ...base, providers: [auth, up] })).rejects.toMatchObject({ kind: "auth" });
    expect(up.calls).toHaveLength(0);
  });
});

describe("contracts", () => {
  it("maps scores to configurable categories", () => {
    expect([95, 80, 79, 60, 59, 40, 39, 0].map((s) => categoryForScore(s))).toEqual([
      "high_fit",
      "high_fit",
      "medium_fit",
      "medium_fit",
      "low_fit",
      "low_fit",
      "not_a_fit",
      "not_a_fit",
    ]);
    expect(categoryForScore(75, { high: 70, potential: 50, low: 30 })).toBe("high_fit");
  });

  it("enforces channel rules for outreach", () => {
    expect(outreachSchemaFor("linkedin_connection").safeParse({ subject: null, body: "x".repeat(301), personalizationPoints: [] }).success).toBe(
      false,
    );
    expect(outreachSchemaFor("email").safeParse({ subject: null, body: "Hello there, a proper body.", personalizationPoints: [] }).success).toBe(
      false,
    );
    expect(outreachAiSchema.safeParse({ subject: "Hi", body: "Hello there, a proper body.", personalizationPoints: [] }).success).toBe(true);
  });

  it("mock provider output always satisfies the schemas", async () => {
    const mock = new MockProvider();
    const icp = {
      targetIndustries: ["Software"],
      targetLocations: ["Germany"],
      minEmployees: 50,
      maxEmployees: 1000,
      targetJobTitles: ["VP Sales"],
      targetSeniorities: [],
      excludedIndustries: ["Gambling"],
      excludedLocations: [],
    };
    const companies = [
      null,
      { name: "A", industry: "Software", employeeCount: 200, city: "Berlin", country: "Germany" },
      { name: "B", industry: "Gambling", employeeCount: null, city: null, country: null },
    ];
    for (const company of companies) {
      const { text } = await mock.complete(
        req({ task: "lead_qualification", input: { icp, lead: { jobTitle: "VP Sales", seniority: null, city: null, country: null }, company } }),
      );
      expect(qualificationAiSchema.safeParse(JSON.parse(text)).success).toBe(true);
    }
    for (const channel of ["email", "linkedin_connection", "follow_up"] as const) {
      const { text } = await mock.complete(
        req({
          task: "outreach_draft",
          input: { channel, lead: { firstName: "Ada", jobTitle: "CTO" }, company: { name: "Acme", industry: "Software" }, offering: "faster RevOps" },
        }),
      );
      expect(outreachSchemaFor(channel).safeParse(JSON.parse(text)).success).toBe(true);
    }
  });
});

describe("Gemini thinking configuration", () => {
  it("uses a thinking level for Gemini 3.x and a token budget for 2.5", () => {
    expect(geminiThinkingConfig("gemini-3.5-flash")).toEqual({ thinkingLevel: "low" });
    expect(geminiThinkingConfig("gemini-2.5-flash")).toEqual({ thinkingBudget: 1024 });
  });
});
