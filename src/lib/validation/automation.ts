import { z } from "zod";

import { OUTREACH_CHANNELS } from "@/lib/outreach";

export const WORKFLOW_KEY_VALUES = ["lead_qualification", "outreach_generation"] as const;

const params = z
  .object({
    channel: z.enum(OUTREACH_CHANNELS).optional(),
    offering: z.string().trim().max(1000).optional(),
    tone: z.enum(["professional", "friendly", "direct"]).optional(),
  })
  .strict();

/** n8n → POST /api/automation/runs */
export const startRunSchema = z
  .object({
    workflow: z.enum(WORKFLOW_KEY_VALUES),
    leadId: z.uuid("leadId must be a UUID"),
    /** Present when the app started the run (n8n claims it). */
    runId: z.uuid().optional(),
    /** For n8n-started runs: a stable key for the triggering event (duplicates replay). */
    idempotencyKey: z.string().trim().min(1).max(200).optional(),
    n8nExecutionId: z.string().trim().max(100).optional(),
    params: params.optional(),
  })
  .strict()
  .refine((v) => v.runId || v.idempotencyKey, { message: "Provide runId (app-started run) or idempotencyKey", path: ["idempotencyKey"] });

export const outreachStepSchema = params.default({});

export const completeRunSchema = z
  .object({
    status: z.enum(["succeeded", "failed"]),
    error: z.string().max(2000).nullish(),
    failedStep: z.string().max(100).nullish(),
    n8nExecutionId: z.string().max(100).nullish(),
    summary: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/** UI → POST /api/workflows/:key/trigger */
export const triggerSchema = z
  .object({
    leadId: z.uuid("Choose a lead"),
    channel: z.enum(OUTREACH_CHANNELS).optional(),
    offering: z.string().trim().max(1000).optional(),
  })
  .strict();
