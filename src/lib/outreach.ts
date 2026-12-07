import { z } from "zod";

export const OUTREACH_PROMPT_VERSION = "outreach-v1";

export const OUTREACH_CHANNELS = ["email", "linkedin_connection", "follow_up"] as const;
export type OutreachChannel = (typeof OUTREACH_CHANNELS)[number];

export const outreachChannelLabels: Record<OutreachChannel, string> = {
  email: "Cold email",
  linkedin_connection: "LinkedIn connection",
  follow_up: "Follow-up email",
};

/** LinkedIn's connection-note limit. */
export const LINKEDIN_NOTE_MAX = 300;

export const DRAFT_STATUSES = ["draft", "approved", "rejected", "sent"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** Provider-facing shape (subject is null for LinkedIn). */
export const outreachAiSchema = z.object({
  subject: z.string().trim().max(150).nullable(),
  body: z.string().trim().min(20).max(3000),
  personalizationPoints: z.array(z.string().trim().min(1).max(200)).max(8),
});
export type OutreachAiOutput = z.infer<typeof outreachAiSchema>;

/** Channel rules enforced on top of the base schema. */
export function outreachSchemaFor(channel: OutreachChannel) {
  return outreachAiSchema.superRefine((v, ctx) => {
    if (channel === "linkedin_connection") {
      if (v.body.length > LINKEDIN_NOTE_MAX) ctx.addIssue({ code: "custom", path: ["body"], message: `LinkedIn notes must be ${LINKEDIN_NOTE_MAX} characters or fewer` });
    } else if (!v.subject) {
      ctx.addIssue({ code: "custom", path: ["subject"], message: "Emails need a subject line" });
    }
  });
}

export const outreachGenerateSchema = z
  .object({
    channel: z.enum(OUTREACH_CHANNELS),
    /** What the sender offers, e.g. "RevOps automation platform that cuts lead response time". */
    offering: z.string().trim().max(1000).optional().default(""),
    tone: z.enum(["professional", "friendly", "direct"]).optional().default("professional"),
    instructions: z.string().trim().max(500).optional().default(""),
    provider: z.enum(["openai", "gemini", "mock"]).optional(),
  })
  .strict();
export type OutreachGenerateInput = z.infer<typeof outreachGenerateSchema>;

export const draftUpdateSchema = z
  .object({
    subject: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(150).nullable().optional()),
    body: z.string().trim().min(1, "The message can't be empty").max(5000).optional(),
  })
  .strict()
  .refine((v) => v.subject !== undefined || v.body !== undefined, { message: "Nothing to update", path: ["_form"] });
