import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, smallint, text, uuid } from "drizzle-orm/pg-core";

import { createdAt, id } from "./_shared";
import { fitCategory } from "./enums";
import { icpProfiles } from "./icp";
import { leads } from "./leads";

/**
 * One row per AI qualification run (append-only history).
 * Stores the exact input the model saw, so every score is explainable and auditable.
 */
export const qualificationResults = pgTable(
  "qualification_results",
  {
    id: id(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    icpProfileId: uuid("icp_profile_id").references(() => icpProfiles.id, { onDelete: "set null" }),
    score: smallint("score").notNull(),
    category: fitCategory("category").notNull(),
    reasoning: text("reasoning").notNull(),
    matchedCriteria: jsonb("matched_criteria").$type<string[]>().notNull().default([]),
    unmatchedCriteria: jsonb("unmatched_criteria").$type<string[]>().notNull().default([]),
    /** Data the AI needed but did not have. Missing data is never guessed. */
    missingInformation: jsonb("missing_information").$type<string[]>().notNull().default([]),
    recommendedAction: text("recommended_action").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputSnapshot: jsonb("input_snapshot").$type<Record<string, unknown>>().notNull(),
    createdAt,
  },
  (t) => [
    index("qualification_results_lead_created_idx").on(t.leadId, t.createdAt.desc()),
    index("qualification_results_icp_profile_id_idx").on(t.icpProfileId),
    check("qualification_results_score_chk", sql`${t.score} between 0 and 100`),
  ],
);
