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

const thresholdsSchema = z
  .string()
  .regex(/^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/, 'QUALIFICATION_THRESHOLDS must look like "80,60,40"')
  .transform((v) => v.split(",").map((n) => Number(n.trim())) as [number, number, number])
  .refine(([h, p, l]) => h <= 100 && h > p && p > l && l > 0, "QUALIFICATION_THRESHOLDS must be descending, e.g. 80,60,40");

export const AI_PROVIDERS = ["openai", "gemini", "anthropic", "mock"] as const;

export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Database (Phase 2)
  DATABASE_URL: optionalString.pipe(
    z.string().url().startsWith("postgres", "DATABASE_URL must be a postgres:// or postgresql:// URL").optional(),
  ),

  // Owner access (Phase 7). Visitors get a read-only demo; the owner signs in to make changes.
  /** Owner sign-in password (min 12 characters). */
  OWNER_PASSWORD: optionalString.pipe(z.string().min(12, "OWNER_PASSWORD must be at least 12 characters").optional()),
  /** Signs owner session cookies (min 32 characters; changing it signs everyone out). */
  AUTH_SECRET: optionalString.pipe(z.string().min(32, "AUTH_SECRET must be at least 32 characters").optional()),

  // AI providers (Phase 4). "mock" = deterministic offline provider for tests/demos (never in production).
  AI_PROVIDER: z.enum(AI_PROVIDERS).default("openai"),
  /** Optional second provider tried when the default one fails (timeout, 5xx, rate limit). */
  AI_FALLBACK_PROVIDER: optionalString.pipe(z.enum(AI_PROVIDERS).optional()),
  OPENAI_API_KEY: optionalString,
  OPENAI_MODEL: optionalString.pipe(z.string().max(100).optional()),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: optionalString.pipe(z.string().max(100).optional()),
  ANTHROPIC_API_KEY: optionalString,
  AI_TIMEOUT_MS: optionalString.pipe(
    z.string().regex(/^\d+$/, "AI_TIMEOUT_MS must be a number of milliseconds").transform(Number).pipe(z.number().int().min(1000).max(120_000)).optional(),
  ),
  /** Score thresholds "high,potential,low", e.g. "80,60,40" (application rule, not a guarantee of intent). */
  QUALIFICATION_THRESHOLDS: optionalString.pipe(thresholdsSchema.optional()),

  // Automation (Phase 5)
  N8N_WEBHOOK_BASE_URL: optionalString.pipe(z.string().url().optional()),
  N8N_WEBHOOK_SECRET: optionalString.pipe(
    z.string().min(32, "N8N_WEBHOOK_SECRET must be at least 32 characters").optional(),
  ),
  /** Public base URL of this app, used by n8n to call back (e.g. https://gtm.example.com). */
  APP_BASE_URL: optionalString.pipe(z.string().url().optional()),
  /** "true" → newly created leads (manual/API) are sent to the n8n qualification workflow. */
  N8N_AUTO_QUALIFY: optionalString.pipe(z.enum(["true", "false"]).optional()).transform((v) => v === "true"),

  // GTM integrations (Phase 6)
  HUBSPOT_ACCESS_TOKEN: optionalString,
  /** Tests / local fake HubSpot only (npm run hubspot:fake). Defaults to https://api.hubapi.com. */
  HUBSPOT_API_BASE_URL: optionalString.pipe(z.string().url().optional()),
  CLAY_API_KEY: optionalString,
  /** Override only for tests/local fakes. */
  CLAY_API_BASE_URL: optionalString.pipe(z.string().url().optional()),
  /** Clay-managed function ids (format function:t_...). Defaults are the ids observed in this workspace. */
  CLAY_ENRICH_COMPANY_ROUTINE_ID: optionalString.pipe(z.string().regex(/^function:t_[A-Za-z0-9]+$/, "Must look like function:t_...").optional()),
  CLAY_ENRICH_PERSON_ROUTINE_ID: optionalString.pipe(z.string().regex(/^function:t_[A-Za-z0-9]+$/, "Must look like function:t_...").optional()),
  /** "true" → before AI qualification, enrich the lead's company with Clay when key company data is missing. */
  CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION: optionalString.pipe(z.enum(["true", "false"]).optional()).transform((v) => v === "true"),
  APOLLO_API_KEY: optionalString,

  // Encrypts integration credentials stored in the database (Phase 6)
  CREDENTIALS_ENCRYPTION_KEY: optionalString.pipe(
    z.string().length(64, "CREDENTIALS_ENCRYPTION_KEY must be 32 bytes as 64 hex characters").optional(),
  ),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema
    .superRefine((env, ctx) => {
      if (!!env.OWNER_PASSWORD !== !!env.AUTH_SECRET) {
        ctx.addIssue({ code: "custom", path: ["AUTH_SECRET"], message: "Set both OWNER_PASSWORD and AUTH_SECRET (or neither)" });
      }
      if (env.NODE_ENV === "production" && (env.AI_PROVIDER === "mock" || env.AI_FALLBACK_PROVIDER === "mock")) {
        ctx.addIssue({ code: "custom", path: ["AI_PROVIDER"], message: "The mock AI provider is not allowed in production" });
      }
    })
    .safeParse(source);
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
    mock: "mock",
  }[env.AI_PROVIDER];
  const aiVar = {
    openai: "OPENAI_API_KEY",
    gemini: "GEMINI_API_KEY",
    anthropic: "ANTHROPIC_API_KEY",
    mock: "(none: deterministic test mode)",
  }[env.AI_PROVIDER];

  return [
    { key: "database", name: "Neon PostgreSQL", configured: !!env.DATABASE_URL, phase: 2, requires: ["DATABASE_URL"] },
    { key: "ai", name: `AI provider (${env.AI_PROVIDER})`, configured: !!aiKey, phase: 4, requires: ["AI_PROVIDER", aiVar] },
    {
      key: "n8n",
      name: "n8n",
      configured: !!env.N8N_WEBHOOK_BASE_URL && !!env.N8N_WEBHOOK_SECRET && !!env.APP_BASE_URL,
      phase: 5,
      requires: ["N8N_WEBHOOK_BASE_URL", "N8N_WEBHOOK_SECRET", "APP_BASE_URL"],
    },
    { key: "hubspot", name: "HubSpot CRM", configured: !!env.HUBSPOT_ACCESS_TOKEN, phase: 6, requires: ["HUBSPOT_ACCESS_TOKEN"] },
    { key: "clay", name: "Clay", configured: !!env.CLAY_API_KEY, phase: 6, requires: ["CLAY_API_KEY"] },
    { key: "apollo", name: "Apollo.io", configured: !!env.APOLLO_API_KEY, phase: 6, requires: ["APOLLO_API_KEY"] },
  ];
}
