import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { id, timestamps } from "./_shared";
import { workspaces } from "./workspaces";

const textArray = (name: string) => text(name).array().notNull().default(sql`'{}'::text[]`);

/** Ideal Customer Profile: the rules the AI scores leads against. */
export const icpProfiles = pgTable(
  "icp_profiles",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    /** Exactly one active profile per workspace is used for qualification. */
    isActive: boolean("is_active").notNull().default(false),
    targetIndustries: textArray("target_industries"),
    targetLocations: textArray("target_locations"),
    minEmployees: integer("min_employees"),
    maxEmployees: integer("max_employees"),
    targetJobTitles: textArray("target_job_titles"),
    targetSeniorities: textArray("target_seniorities"),
    /** Free-form traits, e.g. "B2B SaaS", "uses Salesforce", "recently raised Series A". */
    businessCharacteristics: textArray("business_characteristics"),
    excludedIndustries: textArray("excluded_industries"),
    excludedLocations: textArray("excluded_locations"),
    /** Free-form disqualifiers, e.g. "competitors", "government agencies". */
    exclusionCriteria: textArray("exclusion_criteria"),
    ...timestamps,
  },
  (t) => [
    index("icp_profiles_workspace_id_idx").on(t.workspaceId),
    uniqueIndex("icp_profiles_one_active_uq").on(t.workspaceId).where(sql`${t.isActive}`),
    uniqueIndex("icp_profiles_workspace_name_uq").on(t.workspaceId, t.name),
    check(
      "icp_profiles_employee_range_chk",
      sql`(${t.minEmployees} is null or ${t.minEmployees} >= 0) and (${t.maxEmployees} is null or ${t.minEmployees} is null or ${t.maxEmployees} >= ${t.minEmployees})`,
    ),
  ],
);
