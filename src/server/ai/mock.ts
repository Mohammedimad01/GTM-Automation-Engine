import "server-only";

import { LINKEDIN_NOTE_MAX } from "@/lib/outreach";
import type { CriterionEvaluation, QualificationAiOutput } from "@/lib/qualification";

import { AiProviderError, type AiProvider, type CompletionRequest, type CompletionResult } from "./types";

/**
 * Deterministic, offline provider for automated tests and keyless demos.
 * It applies simple rules to the same structured input a real model receives.
 * Results are stored with provider "mock" and labelled as test output in the UI.
 * Disallowed in production (see src/lib/env.ts).
 */
export class MockProvider implements AiProvider {
  readonly name = "mock" as const;
  readonly model = "mock-deterministic-v1";

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const output =
      req.task === "lead_qualification" ? mockQualification(req.input as QualificationInput) : req.task === "outreach_draft" ? mockOutreach(req.input as OutreachInput) : null;
    if (!output) throw new AiProviderError("mock", "bad_request", `Mock provider has no responder for task "${req.task}"`);
    return { text: JSON.stringify(output), model: this.model, usage: { inputTokens: null, outputTokens: null, totalTokens: null } };
  }
}

type QualificationInput = {
  icp: {
    targetIndustries: string[];
    targetLocations: string[];
    minEmployees: number | null;
    maxEmployees: number | null;
    targetJobTitles: string[];
    targetSeniorities: string[];
    excludedIndustries: string[];
    excludedLocations: string[];
  };
  lead: { jobTitle: string | null; seniority: string | null; city: string | null; country: string | null };
  company: { name: string; industry: string | null; employeeCount: number | null; city: string | null; country: string | null } | null;
};

const lc = (s: string | null | undefined) => (s ?? "").toLowerCase().trim();
const includesAny = (value: string, list: string[]) => list.some((x) => value.includes(lc(x)) || lc(x).includes(value));

function mockQualification({ icp, lead, company }: QualificationInput): QualificationAiOutput {
  const criteria: CriterionEvaluation[] = [];
  const missing: string[] = [];
  const add = (c: CriterionEvaluation, weight: number) => criteria.push(c) && weights.push(weight);
  const weights: number[] = [];

  if (icp.targetIndustries.length) {
    const industry = lc(company?.industry);
    if (!industry) {
      add({ criterion: "Target industry", result: "unknown", evidence: "Company industry is not on record", basis: "missing" }, 30);
      missing.push("Company industry");
    } else {
      const hit = includesAny(industry, icp.targetIndustries);
      add({ criterion: "Target industry", result: hit ? "match" : "no_match", evidence: `Company industry is "${company!.industry}"`, basis: "verified" }, 30);
    }
  }
  if (icp.minEmployees !== null || icp.maxEmployees !== null) {
    const n = company?.employeeCount ?? null;
    if (n === null) {
      add({ criterion: "Company size", result: "unknown", evidence: "Employee count is not on record", basis: "missing" }, 20);
      missing.push("Employee count");
    } else {
      const ok = (icp.minEmployees === null || n >= icp.minEmployees) && (icp.maxEmployees === null || n <= icp.maxEmployees);
      add({ criterion: "Company size", result: ok ? "match" : "no_match", evidence: `${n} employees on record`, basis: "verified" }, 20);
    }
  }
  if (icp.targetJobTitles.length) {
    const title = lc(lead.jobTitle);
    if (!title) {
      add({ criterion: "Target job title", result: "unknown", evidence: "Job title is not on record", basis: "missing" }, 30);
      missing.push("Job title");
    } else {
      const hit = includesAny(title, icp.targetJobTitles);
      add({ criterion: "Target job title", result: hit ? "match" : "no_match", evidence: `Job title is "${lead.jobTitle}"`, basis: "verified" }, 30);
    }
  }
  if (icp.targetLocations.length) {
    const place = [lc(lead.city), lc(lead.country), lc(company?.city), lc(company?.country)].filter(Boolean);
    if (!place.length) {
      add({ criterion: "Target location", result: "unknown", evidence: "No location on record", basis: "missing" }, 20);
      missing.push("Location");
    } else {
      const hit = place.some((p) => includesAny(p, icp.targetLocations));
      add({ criterion: "Target location", result: hit ? "match" : "no_match", evidence: `Location on record: ${place.join(", ")}`, basis: "verified" }, 20);
    }
  }
  if (!company) missing.push("Associated company");

  const possible = weights.reduce((a, b) => a + b, 0) || 1;
  const earned = criteria.reduce((sum, c, i) => sum + weights[i] * (c.result === "match" ? 1 : c.result === "partial" ? 0.5 : c.result === "unknown" ? 0.3 : 0), 0);
  let score = Math.round((earned / possible) * 100);
  if (company?.industry && includesAny(lc(company.industry), icp.excludedIndustries)) {
    criteria.push({ criterion: "Exclusion: industry", result: "no_match", evidence: `"${company.industry}" is an excluded industry`, basis: "verified" });
    score = Math.min(score, 15);
  }
  if (criteria.length === 0) criteria.push({ criterion: "ICP criteria", result: "unknown", evidence: "The active ICP defines no measurable criteria", basis: "missing" });

  return {
    score,
    summary: `Mock evaluation of ${criteria.length} criteria: ${criteria.filter((c) => c.result === "match").length} matched, ${criteria.filter((c) => c.result === "unknown").length} unknown because data is missing. Deterministic test output, not an AI judgement.`,
    criteria,
    missingInformation: missing,
    recommendedAction: score >= 60 ? "Generate a personalized outreach draft and review it." : missing.length ? "Enrich the missing data, then re-qualify." : "Deprioritize; the lead does not match the ICP.",
  };
}

type OutreachInput = {
  channel: "email" | "linkedin_connection" | "follow_up";
  lead: { firstName: string | null; jobTitle: string | null };
  company: { name: string; industry: string | null } | null;
  offering: string;
};

function mockOutreach({ channel, lead, company, offering }: OutreachInput) {
  const name = lead.firstName ?? "there";
  const at = company ? ` at ${company.name}` : "";
  const what = offering || "[what you offer]";
  if (channel === "linkedin_connection") {
    const body = `Hi ${name}, I work with ${lead.jobTitle ?? "leaders"}${at ? " in " + (company?.industry ?? "your space") : ""} on ${what}. Would be glad to connect. [Your name]`;
    return { subject: null, body: body.slice(0, LINKEDIN_NOTE_MAX), personalizationPoints: [lead.jobTitle, company?.name].filter(Boolean) as string[] };
  }
  const follow = channel === "follow_up";
  return {
    subject: follow ? `Following up${company ? ` · ${company.name}` : ""}` : `Idea for ${company?.name ?? "your team"}`,
    body: `Hi ${name},\n\n${follow ? "Following up on my previous note. " : ""}As ${lead.jobTitle ?? "a leader"}${at}, you may be looking at ${what}.\n\nWould a 15-minute call next week be useful?\n\nBest,\n[Your name]\n[Your company]`,
    personalizationPoints: [lead.jobTitle, company?.name].filter(Boolean) as string[],
  };
}
