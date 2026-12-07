import { sql } from "drizzle-orm";
import { check, index, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { id, timestamps } from "./_shared";
import { companies } from "./companies";
import { fitCategory, leadSource, leadStatus } from "./enums";
import { workspaces } from "./workspaces";

/** A person (prospect) at a company. */
export const leads = pgTable(
  "leads",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Optional: a lead can exist before its company is known. */
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    firstName: text("first_name"),
    lastName: text("last_name"),
    email: text("email"),
    jobTitle: text("job_title"),
    seniority: text("seniority"),
    linkedinUrl: text("linkedin_url"),
    phone: text("phone"),
    country: text("country"),
    city: text("city"),
    source: leadSource("source").notNull().default("manual"),
    status: leadStatus("status").notNull().default("new"),
    /**
     * Latest AI score, copied from qualification_results for fast sort/filter.
     * The full history lives in qualification_results.
     */
    icpScore: smallint("icp_score"),
    fitCategory: fitCategory("fit_category"),
    qualifiedAt: timestamp("qualified_at", { withTimezone: true }),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("leads_workspace_email_uq").on(t.workspaceId, sql`lower(${t.email})`),
    index("leads_company_id_idx").on(t.companyId),
    index("leads_workspace_status_idx").on(t.workspaceId, t.status),
    index("leads_workspace_score_idx").on(t.workspaceId, t.icpScore.desc().nullsLast()),
    index("leads_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
    index("leads_workspace_source_idx").on(t.workspaceId, t.source),
    check("leads_icp_score_chk", sql`${t.icpScore} is null or ${t.icpScore} between 0 and 100`),
    check(
      "leads_identity_chk",
      sql`${t.email} is not null or ${t.linkedinUrl} is not null or ${t.firstName} is not null or ${t.lastName} is not null`,
    ),
  ],
);
