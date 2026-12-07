import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { companies, leads, qualificationResults } from "@/db/schema";
import { leadDisplayName } from "@/lib/display";
import { fitCategoryLabels, type LeadStatus } from "@/lib/domain";
import { getServerEnv, type AiProviderName } from "@/lib/env";
import {
  categoryForScore,
  DEFAULT_THRESHOLDS,
  QUALIFICATION_PROMPT_VERSION,
  qualificationAiSchema,
  type CriterionEvaluation,
  type Thresholds,
} from "@/lib/qualification";

import { activityInsert } from "./activities";
import type { ClayClient } from "./clay/client";
import { enrichCompanyForQualification, latestClayFacts, type PreQualificationEnrichment } from "./clay/enrichment";
import { generateStructured, type AiProvider, type AiUsage } from "./ai";
import { NotFoundError, ValidationError } from "./errors";
import { getActiveIcp, type IcpProfile } from "./icp";

/** Score cap when a lead matches an exclusion rule (deterministic guardrail on top of the AI). */
export const EXCLUSION_SCORE_CAP = 20;

/**
 * matched/unmatched_criteria are jsonb columns. The schema annotates them as
 * string[], but they store structured CriterionEvaluation objects
 * ({ criterion, result, evidence, basis }). The cast happens only here; the
 * database schema is unchanged (no migration needed: jsonb accepts both).
 */
export type QualificationResult = Omit<typeof qualificationResults.$inferSelect, "matchedCriteria" | "unmatchedCriteria"> & {
  matchedCriteria: CriterionEvaluation[];
  unmatchedCriteria: CriterionEvaluation[];
};

export function getThresholds(): Thresholds {
  const t = getServerEnv().QUALIFICATION_THRESHOLDS;
  return t ? { high: t[0], potential: t[1], low: t[2] } : DEFAULT_THRESHOLDS;
}

type CompanyFacts = {
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  employeeCount: number | null;
  city: string | null;
  country: string | null;
  description: string | null;
  /** Extra signals from the latest Clay enrichment (third-party data, may be outdated). */
  thirdPartyData: {
    source: "Clay";
    enrichedAt: string;
    sizeRange: string | null;
    annualRevenueRange: string | null;
    fundingRange: string | null;
    founded: number | null;
    companyType: string | null;
    businessType: string[];
    tags: string[];
    businessStage: string | null;
    revenueStreams: string[];
  } | null;
};

/** Exactly what the AI sees. Stored verbatim in qualification_results.input_snapshot. */
export type QualificationInput = {
  lead: {
    name: string;
    jobTitle: string | null;
    seniority: string | null;
    city: string | null;
    country: string | null;
    /** Only the domain is shared with the AI provider, never the full address. */
    emailDomain: string | null;
    hasLinkedinProfile: boolean;
    notes: string | null;
  };
  company: CompanyFacts | null;
  icp: {
    name: string;
    idealCustomerDescription: string | null;
    targetIndustries: string[];
    targetLocations: string[];
    minEmployees: number | null;
    maxEmployees: number | null;
    targetJobTitles: string[];
    targetSeniorities: string[];
    businessCharacteristics: string[];
    excludedIndustries: string[];
    excludedLocations: string[];
    exclusionCriteria: string[];
  };
};

export const QUALIFICATION_SYSTEM_PROMPT = `You are a B2B revenue-operations analyst. Evaluate how well ONE lead fits an Ideal Customer Profile (ICP).

Rules:
- Use ONLY the JSON data provided. Never invent or look up facts about the person or company.
- company.thirdPartyData comes from Clay, a third-party data provider (it may be outdated). You may use it as data with basis "verified" and must name "Clay" in the evidence.
- A null or missing field is UNKNOWN. For criteria that depend on it, use result "unknown", basis "missing", and list the field in missingInformation.
- basis "verified": the evidence is stated in the provided data. Quote or name the field in "evidence".
- basis "assumption": a reasonable inference (e.g. seniority from a job title). Say it is an inference in "evidence".
- Evaluate each relevant ICP criterion separately (industry, size, location, job title, seniority, business characteristics, exclusions). Skip criteria the ICP leaves empty.
- If an exclusion clearly applies, the score must be 20 or lower.
- The score (0–100) measures ICP fit given the available data, not buying intent. Missing data should lower confidence, not be treated as a match.
- recommendedAction: one concrete next step for a sales rep (e.g. enrich a missing field, generate outreach, deprioritize).`;

function buildInput(lead: typeof leads.$inferSelect, company: CompanyFacts | null, icp: IcpProfile): QualificationInput {
  return {
    lead: {
      name: leadDisplayName(lead),
      jobTitle: lead.jobTitle,
      seniority: lead.seniority,
      city: lead.city,
      country: lead.country,
      emailDomain: lead.email?.split("@")[1] ?? null,
      hasLinkedinProfile: !!lead.linkedinUrl,
      notes: lead.notes ? lead.notes.slice(0, 1000) : null,
    },
    company,
    icp: {
      name: icp.name,
      idealCustomerDescription: icp.description,
      targetIndustries: icp.targetIndustries,
      targetLocations: icp.targetLocations,
      minEmployees: icp.minEmployees,
      maxEmployees: icp.maxEmployees,
      targetJobTitles: icp.targetJobTitles,
      targetSeniorities: icp.targetSeniorities,
      businessCharacteristics: icp.businessCharacteristics,
      excludedIndustries: icp.excludedIndustries,
      excludedLocations: icp.excludedLocations,
      exclusionCriteria: icp.exclusionCriteria,
    },
  };
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Fields the ICP needs that the data doesn't have. Computed in code so gaps are never hidden. */
export function detectMissingInformation(input: QualificationInput): string[] {
  const { lead, company, icp } = input;
  const missing: string[] = [];
  if (!company) missing.push("Associated company");
  if (icp.targetIndustries.length && !company?.industry) missing.push("Company industry");
  if ((icp.minEmployees !== null || icp.maxEmployees !== null) && company?.employeeCount == null) missing.push("Company employee count");
  if (icp.targetJobTitles.length && !lead.jobTitle) missing.push("Job title");
  if (icp.targetLocations.length && !lead.country && !lead.city && !company?.country && !company?.city) missing.push("Location");
  if (icp.businessCharacteristics.length && !company?.description) missing.push("Company description (needed to assess business characteristics)");
  return missing;
}

/** Exclusion rules applied in code; returns the reason if one matches. */
export function detectExclusion(input: QualificationInput): string | null {
  const { lead, company, icp } = input;
  const industry = norm(company?.industry);
  const hitIndustry = industry && icp.excludedIndustries.find((x) => industry === norm(x) || industry.includes(norm(x)));
  if (hitIndustry) return `Company industry "${company!.industry}" is excluded ("${hitIndustry}")`;
  const places = [lead.city, lead.country, company?.city, company?.country].map(norm).filter(Boolean);
  const hitPlace = icp.excludedLocations.find((x) => places.includes(norm(x)));
  if (hitPlace) return `Location "${hitPlace}" is excluded`;
  return null;
}

function mergeMissing(fromAi: string[], fromCode: string[]): string[] {
  const out = [...fromCode];
  const seen = new Set(out.map(norm));
  for (const m of fromAi) {
    if (seen.has(norm(m))) continue;
    out.push(m);
    seen.add(norm(m));
  }
  return out.slice(0, 20);
}

/** Status rule: only early-stage leads move automatically; later funnel stages are never overwritten. */
function nextStatus(current: LeadStatus, score: number, t: Thresholds): LeadStatus {
  if (current !== "new" && current !== "enriched") return current;
  if (score >= t.potential) return "qualified";
  if (score < t.low) return "disqualified";
  return current;
}

export type QualifyOptions = {
  preferredProvider?: AiProviderName;
  /** Tests inject deterministic providers here. */
  providers?: AiProvider[];
  source?: "manual" | "n8n" | "api";
  executionId?: string;
  /** Enrich the company with Clay first when ICP-relevant data is missing. Defaults to CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION. */
  enrich?: boolean;
  /** Tests inject a fake Clay client here. */
  clayClient?: ClayClient;
  enrichTimeoutMs?: number;
  enrichPollIntervalMs?: number;
};

export type QualifyOutcome = {
  result: QualificationResult;
  statusChange: { from: LeadStatus; to: LeadStatus } | null;
  ai: {
    provider: AiProviderName;
    model: string;
    usage: AiUsage;
    latencyMs: number;
    attempts: number;
  };
  /** null when enrichment was not requested (setting off). */
  enrichment: PreQualificationEnrichment | null;
};

export async function qualifyLead(workspaceId: string, leadId: string, options: QualifyOptions = {}): Promise<QualifyOutcome> {
  const db = getDb();
  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  if (!lead) throw new NotFoundError("Lead");

  const icp = await getActiveIcp(workspaceId);
  if (!icp) throw new ValidationError("No active ICP profile. Create or activate one in the ICP Builder first.", { _form: "No active ICP profile" });

  const loadCompany = async () =>
    lead.companyId
      ? ((
          await db
            .select()
            .from(companies)
            .where(and(eq(companies.id, lead.companyId), eq(companies.workspaceId, workspaceId)))
            .limit(1)
        )[0] ?? null)
      : null;
  let companyRow = await loadCompany();

  // Optional Clay enrichment first, only if ICP-relevant company data is missing (never fails qualification).
  const enrich = options.enrich ?? getServerEnv().CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION;
  let enrichment: PreQualificationEnrichment | null = null;
  if (enrich && companyRow) {
    enrichment = await enrichCompanyForQualification(workspaceId, companyRow, icp, {
      client: options.clayClient,
      timeoutMs: options.enrichTimeoutMs,
      pollIntervalMs: options.enrichPollIntervalMs,
    });
    if (enrichment.attempted && enrichment.status === "succeeded" && enrichment.fieldsUpdated.length) companyRow = await loadCompany();
  }

  let company: CompanyFacts | null = null;
  if (companyRow) {
    const clay = await latestClayFacts(workspaceId, companyRow.id);
    company = {
      name: companyRow.name,
      domain: companyRow.domain,
      website: companyRow.website,
      industry: companyRow.industry,
      employeeCount: companyRow.employeeCount,
      city: companyRow.city,
      country: companyRow.country,
      description: companyRow.description,
      thirdPartyData: clay
        ? {
            source: "Clay",
            enrichedAt: clay.enrichedAt,
            sizeRange: clay.sizeRange,
            annualRevenueRange: clay.annualRevenueRange,
            fundingRange: clay.fundingRange,
            founded: clay.founded,
            companyType: clay.companyType,
            businessType: clay.businessType,
            tags: clay.tags,
            businessStage: clay.businessStage,
            revenueStreams: clay.revenueStreams,
          }
        : null,
    };
  }

  const input = buildInput(lead, company, icp);
  const ai = await generateStructured({
    task: "lead_qualification",
    system: QUALIFICATION_SYSTEM_PROMPT,
    prompt: `Evaluate this lead against the ICP. Data (JSON):\n${JSON.stringify(input, null, 2)}`,
    schemaName: "lead_qualification",
    providerSchema: qualificationAiSchema,
    schema: qualificationAiSchema,
    input,
    maxOutputTokens: 2000,
    preferredProvider: options.preferredProvider,
    providers: options.providers,
  });

  // Deterministic guardrails on top of the validated AI output.
  const thresholds = getThresholds();
  const exclusion = detectExclusion(input);
  const score = exclusion ? Math.min(ai.data.score, EXCLUSION_SCORE_CAP) : ai.data.score;
  const criteria = [...ai.data.criteria];
  if (exclusion && !criteria.some((c) => norm(c.criterion).includes("exclu"))) {
    criteria.push({
      criterion: "Exclusion rule",
      result: "no_match",
      evidence: exclusion,
      basis: "verified",
    });
  }
  let summary =
    exclusion && ai.data.score > EXCLUSION_SCORE_CAP
      ? `${ai.data.summary} Score capped at ${EXCLUSION_SCORE_CAP} by exclusion rule: ${exclusion}.`
      : ai.data.summary;
  const enrichmentNote = enrichmentSummary(enrichment);
  if (enrichmentNote) summary = `${summary} ${enrichmentNote}`;
  const category = categoryForScore(score, thresholds);
  const missingInformation = mergeMissing(ai.data.missingInformation, detectMissingInformation(input));
  const status = nextStatus(lead.status, score, thresholds);
  const statusChange = status !== lead.status ? { from: lead.status, to: status } : null;

  const id = uuidv7();
  const now = new Date();
  const name = leadDisplayName(lead);
  await db.batch([
    db.insert(qualificationResults).values({
      id,
      leadId,
      icpProfileId: icp.id,
      score,
      category,
      reasoning: summary,
      matchedCriteria: criteria.filter((c) => c.result === "match" || c.result === "partial") as unknown as string[],
      unmatchedCriteria: criteria.filter((c) => c.result === "no_match" || c.result === "unknown") as unknown as string[],
      missingInformation,
      recommendedAction: ai.data.recommendedAction,
      provider: ai.provider,
      model: ai.model,
      promptVersion: QUALIFICATION_PROMPT_VERSION,
      inputSnapshot: {
        promptVersion: QUALIFICATION_PROMPT_VERSION,
        thresholds,
        input,
        guardrails: { aiScore: ai.data.score, exclusion, enrichment },
      },
    }),
    db
      .update(leads)
      .set({ icpScore: score, fitCategory: category, qualifiedAt: now, status })
      .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId))),
    activityInsert({
      workspaceId,
      leadId,
      companyId: lead.companyId,
      type: "lead_qualified",
      description: `Lead "${name}" scored ${score}/100 (${fitCategoryLabels[category]}) against ICP "${icp.name}"`,
      metadata: {
        qualificationResultId: id,
        score,
        category,
        provider: ai.provider,
        model: ai.model,
        usage: ai.usage,
        latencyMs: ai.latencyMs,
        statusChange,
        source: options.source ?? "manual",
        executionId: options.executionId ?? null,
        enrichment,
      },
    }),
  ]);

  const [saved] = await listQualifications(workspaceId, leadId, 1);
  return {
    result: saved,
    statusChange,
    ai: {
      provider: ai.provider,
      model: ai.model,
      usage: ai.usage,
      latencyMs: ai.latencyMs,
      attempts: ai.attempts,
    },
    enrichment,
  };
}

/** One sentence appended to the reasoning when Clay enrichment did not fill the gaps, so missing data is never silent. */
export function enrichmentSummary(e: PreQualificationEnrichment | null): string | null {
  if (!e || !e.missing.length) return null;
  if (!e.attempted) return `Clay enrichment skipped (${e.reason}); qualified with the available data, missing: ${e.missing.join(", ")}.`;
  if (e.status === "failed")
    return `Clay enrichment failed (${e.error ?? "unknown error"}); qualified with the available data, missing: ${e.missing.join(", ")}.`;
  if (e.status === "in_progress") return `Clay enrichment was still running; qualified with the available data, missing: ${e.missing.join(", ")}.`;
  return null;
}

/** Qualification history for a lead, newest first (workspace-scoped through the lead). */
export async function listQualifications(workspaceId: string, leadId: string, limit = 20): Promise<QualificationResult[]> {
  const rows = await getDb()
    .select({ result: qualificationResults })
    .from(qualificationResults)
    .innerJoin(leads, eq(leads.id, qualificationResults.leadId))
    .where(and(eq(qualificationResults.leadId, leadId), eq(leads.workspaceId, workspaceId)))
    .orderBy(desc(qualificationResults.createdAt), desc(qualificationResults.id))
    .limit(limit);
  return rows.map((r) => r.result as unknown as QualificationResult);
}

export type RecentQualification = QualificationResult & { leadName: string };

export async function listRecentQualifications(workspaceId: string, limit = 50): Promise<RecentQualification[]> {
  const rows = await getDb()
    .select({
      result: qualificationResults,
      firstName: leads.firstName,
      lastName: leads.lastName,
      email: leads.email,
    })
    .from(qualificationResults)
    .innerJoin(leads, eq(leads.id, qualificationResults.leadId))
    .where(eq(leads.workspaceId, workspaceId))
    .orderBy(desc(qualificationResults.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    ...(r.result as unknown as QualificationResult),
    leadName: leadDisplayName({
      firstName: r.firstName,
      lastName: r.lastName,
      email: r.email,
    }),
  }));
}
