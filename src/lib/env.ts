import "server-only";

import { z } from "zod";

/**
 * Server-side environment variables, validated with Zod.
 *
 * `server-only` makes the build fail if this module is imported from a
 * Client Component, so secrets cannot leak into the browser bundle.
 *
 * Every integration is optional in Phase 1. Later phases tighten this
 * (e.g. DATABASE_URL becomes required in Phase 2).
 */

const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Database (Phase 2)
  DATABASE_URL: optionalString.pipe(
    z.string().url().startsWith("postgres", "DATABASE_URL must be a postgres:// or postgresql:// URL").optional(),
  ),

  // AI providers (Phase 4)
  AI_PROVIDER: z.enum(["openai", "gemini", "anthropic"]).default("openai"),
  OPENAI_API_KEY: optionalString,
  GEMINI_API_KEY: optionalString,
  ANTHROPIC_API_KEY: optionalString,

  // Automation (Phase 5)
  N8N_WEBHOOK_BASE_URL: optionalString.pipe(z.string().url().optional()),
  N8N_WEBHOOK_SECRET: optionalString.pipe(
    z.string().min(32, "N8N_WEBHOOK_SECRET must be at least 32 characters").optional(),
  ),

  // GTM integrations (Phase 6)
  HUBSPOT_ACCESS_TOKEN: optionalString,
  CLAY_API_KEY: optionalString,
  APOLLO_API_KEY: optionalString,

  // Encrypts integration credentials stored in the database (Phase 6)
  CREDENTIALS_ENCRYPTION_KEY: optionalString.pipe(
    z.string().length(64, "CREDENTIALS_ENCRYPTION_KEY must be 32 bytes as 64 hex characters").optional(),
  ),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return result.data;
}

let cached: ServerEnv | undefined;

/** Validated server environment, parsed once per process. */
export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}

export type IntegrationKey = "database" | "ai" | "n8n" | "hubspot" | "clay" | "apollo";

export type IntegrationStatus = {
  key: IntegrationKey;
  name: string;
  configured: boolean;
  phase: number;
  /** Variables that must be set; names only, never values. */
  requires: string[];
};

/**
 * Whether each integration has its credentials present. "Configured" only
 * means the variables are set, not that a live connection was tested.
 */
export function getIntegrationStatus(env: ServerEnv = getServerEnv()): IntegrationStatus[] {
  const aiKey = {
    openai: env.OPENAI_API_KEY,
    gemini: env.GEMINI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
  }[env.AI_PROVIDER];
  const aiVar = {
    openai: "OPENAI_API_KEY",
    gemini: "GEMINI_API_KEY",
    anthropic: "ANTHROPIC_API_KEY",
  }[env.AI_PROVIDER];

  return [
    { key: "database", name: "Neon PostgreSQL", configured: !!env.DATABASE_URL, phase: 2, requires: ["DATABASE_URL"] },
    { key: "ai", name: `AI provider (${env.AI_PROVIDER})`, configured: !!aiKey, phase: 4, requires: ["AI_PROVIDER", aiVar] },
    {
      key: "n8n",
      name: "n8n",
      configured: !!env.N8N_WEBHOOK_BASE_URL && !!env.N8N_WEBHOOK_SECRET,
      phase: 5,
      requires: ["N8N_WEBHOOK_BASE_URL", "N8N_WEBHOOK_SECRET"],
    },
    { key: "hubspot", name: "HubSpot CRM", configured: !!env.HUBSPOT_ACCESS_TOKEN, phase: 6, requires: ["HUBSPOT_ACCESS_TOKEN"] },
    { key: "clay", name: "Clay", configured: !!env.CLAY_API_KEY, phase: 6, requires: ["CLAY_API_KEY"] },
    { key: "apollo", name: "Apollo.io", configured: !!env.APOLLO_API_KEY, phase: 6, requires: ["APOLLO_API_KEY"] },
  ];
}
