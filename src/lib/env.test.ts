import { describe, expect, it } from "vitest";

import { getIntegrationStatus, parseServerEnv } from "@/lib/env";

describe("parseServerEnv", () => {
  it("accepts an empty environment (all integrations optional in Phase 1)", () => {
    const env = parseServerEnv({});
    expect(env.AI_PROVIDER).toBe("openai");
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it("treats empty strings as unset", () => {
    const env = parseServerEnv({ DATABASE_URL: "  ", OPENAI_API_KEY: "" });
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
  });

  it("accepts a valid Postgres URL", () => {
    const env = parseServerEnv({ DATABASE_URL: "postgresql://u:p@host.neon.tech/db?sslmode=require" });
    expect(env.DATABASE_URL).toContain("neon.tech");
  });

  it("rejects a non-Postgres DATABASE_URL", () => {
    expect(() => parseServerEnv({ DATABASE_URL: "https://example.com" })).toThrow(/DATABASE_URL/);
  });

  it("rejects an unknown AI provider", () => {
    expect(() => parseServerEnv({ AI_PROVIDER: "llama" })).toThrow(/AI_PROVIDER/);
  });

  it("rejects a short webhook secret", () => {
    expect(() => parseServerEnv({ N8N_WEBHOOK_SECRET: "short" })).toThrow(/N8N_WEBHOOK_SECRET/);
  });

  it("never puts secret values in error messages", () => {
    const secret = "postgres-but-not-a-url-SECRET123";
    try {
      parseServerEnv({ DATABASE_URL: secret });
    } catch (error) {
      expect((error as Error).message).not.toContain("SECRET123");
    }
  });
});

describe("getIntegrationStatus", () => {
  it("reports nothing configured for an empty environment", () => {
    const status = getIntegrationStatus(parseServerEnv({}));
    expect(status.every((s) => !s.configured)).toBe(true);
  });

  it("checks the key of the selected AI provider", () => {
    const env = parseServerEnv({ AI_PROVIDER: "gemini", OPENAI_API_KEY: "sk-x" });
    const ai = getIntegrationStatus(env).find((s) => s.key === "ai");
    expect(ai?.configured).toBe(false);
    expect(ai?.requires).toContain("GEMINI_API_KEY");
  });

  it("requires both n8n URL and secret", () => {
    const env = parseServerEnv({ N8N_WEBHOOK_BASE_URL: "https://n8n.example.com/webhook" });
    expect(getIntegrationStatus(env).find((s) => s.key === "n8n")?.configured).toBe(false);
  });

  it("never exposes values, only variable names", () => {
    const env = parseServerEnv({ HUBSPOT_ACCESS_TOKEN: "pat-na1-zq81xv" });
    expect(JSON.stringify(getIntegrationStatus(env))).not.toContain("zq81xv");
  });
});
