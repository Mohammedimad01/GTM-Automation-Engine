import { z } from "zod";

import type { FitCategory } from "@/lib/domain";

/**
 * AI qualification contract, shared by server (validation) and UI (display).
 * Scores reflect ICP FIT based on available data, not buying intent.
 */

/** v2: company.thirdPartyData (Clay) added to the input. */
export const QUALIFICATION_PROMPT_VERSION = "qualification-v2";

export type Thresholds = { high: number; potential: number; low: number };
/** Default category thresholds; override with QUALIFICATION_THRESHOLDS="80,60,40". */
export const DEFAULT_THRESHOLDS: Thresholds = { high: 80, potential: 60, low: 40 };

export function categoryForScore(score: number, t: Thresholds = DEFAULT_THRESHOLDS): FitCategory {
  if (score >= t.high) return "high_fit";
  if (score >= t.potential) return "medium_fit";
  if (score >= t.low) return "low_fit";
  return "not_a_fit";
}

export const CRITERION_RESULTS = ["match", "partial", "no_match", "unknown"] as const;
/** verified = stated in the provided data · assumption = inferred · missing = no data available. */
export const EVIDENCE_BASIS = ["verified", "assumption", "missing"] as const;

export const criterionSchema = z.object({
  criterion: z.string().trim().min(1).max(200),
  result: z.enum(CRITERION_RESULTS),
  evidence: z.string().trim().max(500),
  basis: z.enum(EVIDENCE_BASIS),
});
export type CriterionEvaluation = z.infer<typeof criterionSchema>;

/** What the AI must return. Validated with Zod before anything is saved. */
export const qualificationAiSchema = z.object({
  score: z.number().int().min(0).max(100),
  summary: z.string().trim().min(20).max(1500),
  criteria: z.array(criterionSchema).min(1).max(15),
  missingInformation: z.array(z.string().trim().min(1).max(200)).max(15),
  recommendedAction: z.string().trim().min(5).max(400),
});
export type QualificationAiOutput = z.infer<typeof qualificationAiSchema>;
