import "server-only";

import { and, desc, eq, inArray, max, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { companies, leads, outreachDrafts, qualificationResults } from "@/db/schema";
import { leadDisplayName } from "@/lib/display";
import type { AiProviderName } from "@/lib/env";
import {
  OUTREACH_PROMPT_VERSION,
  outreachAiSchema,
  outreachChannelLabels,
  outreachSchemaFor,
  type DraftStatus,
  type OutreachChannel,
  type OutreachGenerateInput,
} from "@/lib/outreach";
import type { CriterionEvaluation } from "@/lib/qualification";

import { activityInsert } from "./activities";
import { generateStructured, type AiProvider } from "./ai";
import { ConflictError, NotFoundError } from "./errors";

export type OutreachDraft = typeof outreachDrafts.$inferSelect;
export type DraftWithLead = OutreachDraft & { leadName: string; leadEmail: string | null };

export const OUTREACH_SYSTEM_PROMPT = `You write B2B sales outreach drafts that a human will review before anything is sent.

Rules:
- Personalize ONLY with facts present in the provided JSON (name, title, company, industry, description, qualification reasoning). Never invent facts, metrics, news, funding, mutual connections, customers or past conversations.
- Write from the sender's perspective. The sender's name and company are unknown: use the placeholders [Your name] and [Your company]. If the offering is missing, use [what you offer].
- If useful information is missing, stay general rather than guessing. Never mention the ICP score, the qualification, or that the message was AI-generated.
- Be concise, specific and respectful: no hype, no false urgency, no spam phrases. End with one low-friction call to action.
- email: subject under 60 characters; body 60–130 words.
- follow_up: a short follow-up to an earlier email (do not claim specifics of the earlier email); subject may start with "Re:" only if natural; body 40–90 words.
- linkedin_connection: subject must be null; body at most 300 characters including spaces.
- personalizationPoints: list each fact from the input you used (e.g. "Job title: VP Sales"). Empty if none.`;

/** Drafts are workspace-scoped through their lead. */
function draftsQuery(workspaceId: string, extra: SQL[] = []) {
  return getDb()
    .select({ draft: outreachDrafts, firstName: leads.firstName, lastName: leads.lastName, email: leads.email })
    .from(outreachDrafts)
    .innerJoin(leads, eq(leads.id, outreachDrafts.leadId))
    .where(and(eq(leads.workspaceId, workspaceId), ...extra));
}

const withLead = (r: { draft: OutreachDraft; firstName: string | null; lastName: string | null; email: string | null }): DraftWithLead => ({
  ...r.draft,
  leadName: leadDisplayName(r),
  leadEmail: r.email,
});

export async function listDrafts(workspaceId: string, opts: { leadId?: string; statuses?: DraftStatus[]; limit?: number } = {}): Promise<DraftWithLead[]> {
  const extra: SQL[] = [];
  if (opts.leadId) extra.push(eq(outreachDrafts.leadId, opts.leadId));
  if (opts.statuses?.length) extra.push(inArray(outreachDrafts.status, opts.statuses));
  const rows = await draftsQuery(workspaceId, extra)
    .orderBy(desc(outreachDrafts.createdAt), desc(outreachDrafts.id))
    .limit(Math.min(opts.limit ?? 100, 200));
  return rows.map(withLead);
}

export async function getDraft(workspaceId: string, id: string): Promise<DraftWithLead | null> {
  const [row] = await draftsQuery(workspaceId, [eq(outreachDrafts.id, id)]).limit(1);
  return row ? withLead(row) : null;
}

export type GenerateOptions = { providers?: AiProvider[]; preferredProvider?: AiProviderName; source?: "manual" | "n8n" | "api"; executionId?: string };

/** Generate a new draft version for a lead and channel. Status starts as "draft": a human must approve it. */
export async function generateDraft(workspaceId: string, leadId: string, request: OutreachGenerateInput, options: GenerateOptions = {}): Promise<OutreachDraft> {
  const db = getDb();
  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  if (!lead) throw new NotFoundError("Lead");

  const [company] = lead.companyId
    ? await db
        .select({
          name: companies.name,
          industry: companies.industry,
          description: companies.description,
          employeeCount: companies.employeeCount,
          city: companies.city,
          country: companies.country,
          website: companies.website,
        })
        .from(companies)
        .where(and(eq(companies.id, lead.companyId), eq(companies.workspaceId, workspaceId)))
        .limit(1)
    : [];
  const [qualification] = await db
    .select()
    .from(qualificationResults)
    .where(eq(qualificationResults.leadId, leadId))
    .orderBy(desc(qualificationResults.createdAt))
    .limit(1);

  const verifiedMatches = qualification
    ? (qualification.matchedCriteria as unknown as CriterionEvaluation[]).filter((c) => c.basis === "verified").map((c) => `${c.criterion}: ${c.evidence}`)
    : [];
  const input = {
    channel: request.channel,
    tone: request.tone,
    offering: request.offering,
    extraInstructions: request.instructions || null,
    lead: { firstName: lead.firstName, lastName: lead.lastName, jobTitle: lead.jobTitle, seniority: lead.seniority, city: lead.city, country: lead.country },
    company: company ?? null,
    qualification: qualification ? { summary: qualification.reasoning, verifiedMatches } : null,
  };

  const ai = await generateStructured({
    task: "outreach_draft",
    system: OUTREACH_SYSTEM_PROMPT,
    prompt: `Write a ${outreachChannelLabels[request.channel]} draft. Data (JSON):\n${JSON.stringify(input, null, 2)}`,
    schemaName: "outreach_draft",
    providerSchema: outreachAiSchema,
    schema: outreachSchemaFor(request.channel),
    input,
    maxOutputTokens: 1200,
    providers: options.providers,
    preferredProvider: options.preferredProvider ?? request.provider,
  });

  const [{ latest }] = await db
    .select({ latest: max(outreachDrafts.version) })
    .from(outreachDrafts)
    .where(and(eq(outreachDrafts.leadId, leadId), eq(outreachDrafts.channel, request.channel)));
  const version = (latest ?? 0) + 1;
  const id = uuidv7();

  await db.batch([
    db.insert(outreachDrafts).values({
      id,
      leadId,
      qualificationResultId: qualification?.id ?? null,
      channel: request.channel,
      subject: request.channel === "linkedin_connection" ? null : ai.data.subject,
      body: ai.data.body,
      status: "draft",
      version,
      provider: ai.provider,
      model: ai.model,
    }),
    activityInsert({
      workspaceId,
      leadId,
      companyId: lead.companyId,
      type: "outreach_draft_generated",
      description: `${outreachChannelLabels[request.channel]} draft v${version} generated for "${leadDisplayName(lead)}" (awaiting approval)`,
      metadata: {
        draftId: id,
        channel: request.channel,
        version,
        provider: ai.provider,
        model: ai.model,
        usage: ai.usage,
        latencyMs: ai.latencyMs,
        promptVersion: OUTREACH_PROMPT_VERSION,
        personalizationPoints: ai.data.personalizationPoints,
        input,
        source: options.source ?? "manual",
        executionId: options.executionId ?? null,
      },
    }),
  ]);
  return (await getDraft(workspaceId, id))!;
}

async function requireDraft(workspaceId: string, id: string): Promise<DraftWithLead> {
  const draft = await getDraft(workspaceId, id);
  if (!draft) throw new NotFoundError("Draft");
  if (draft.status === "sent") throw new ConflictError("This draft was already sent and can't be changed");
  return draft;
}

/**
 * Edit a draft. Editing an APPROVED draft returns it to "draft": the approval
 * covered the old text, so the new text must be approved again.
 */
export async function updateDraft(workspaceId: string, id: string, patch: { subject?: string | null; body?: string }): Promise<OutreachDraft> {
  const draft = await requireDraft(workspaceId, id);
  if (draft.channel === "linkedin_connection" && patch.body && patch.body.length > 300) {
    throw new ConflictError("LinkedIn connection notes must be 300 characters or fewer");
  }
  await getDb()
    .update(outreachDrafts)
    .set({
      ...(patch.subject !== undefined && draft.channel !== "linkedin_connection" ? { subject: patch.subject } : {}),
      ...(patch.body !== undefined ? { body: patch.body } : {}),
      status: "draft",
      approvedAt: null,
      approvedById: null,
    })
    .where(eq(outreachDrafts.id, id));
  return (await getDraft(workspaceId, id))!;
}

/** Human approval. Records who and when. (Nothing is sent: there is no send operation in this app.) */
export async function approveDraft(workspaceId: string, id: string, approverId: string): Promise<OutreachDraft> {
  const draft = await requireDraft(workspaceId, id);
  if (draft.status === "approved") return draft;
  await getDb().batch([
    getDb().update(outreachDrafts).set({ status: "approved", approvedAt: new Date(), approvedById: approverId }).where(eq(outreachDrafts.id, id)),
    activityInsert({
      workspaceId,
      leadId: draft.leadId,
      actorId: approverId,
      type: "outreach_draft_approved",
      description: `${outreachChannelLabels[draft.channel as OutreachChannel]} draft v${draft.version} for "${draft.leadName}" was approved`,
      metadata: { draftId: id },
    }),
  ]);
  return (await getDraft(workspaceId, id))!;
}

export async function rejectDraft(workspaceId: string, id: string, actorId: string): Promise<OutreachDraft> {
  const draft = await requireDraft(workspaceId, id);
  if (draft.status === "rejected") return draft;
  await getDb().batch([
    getDb().update(outreachDrafts).set({ status: "rejected", approvedAt: null, approvedById: null }).where(eq(outreachDrafts.id, id)),
    activityInsert({
      workspaceId,
      leadId: draft.leadId,
      actorId,
      type: "outreach_draft_rejected",
      description: `${outreachChannelLabels[draft.channel as OutreachChannel]} draft v${draft.version} for "${draft.leadName}" was rejected`,
      metadata: { draftId: id },
    }),
  ]);
  return (await getDraft(workspaceId, id))!;
}
