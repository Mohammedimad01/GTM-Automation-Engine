import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { createdAt, id, timestamps } from "./_shared";
import { enrichmentProvider, runStatus } from "./enums";
import { workspaces } from "./workspaces";

/** Accounts (organizations) we prospect into. One company → many leads. */
export const companies = pgTable(
  "companies",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Normalized bare domain, e.g. "acme.com". Used to de-duplicate companies. */
    domain: text("domain"),
    website: text("website"),
    industry: text("industry"),
    employeeCount: integer("employee_count"),
    country: text("country"),
    city: text("city"),
    description: text("description"),
    linkedinUrl: text("linkedin_url"),
    lastEnrichedAt: timestamp("last_enriched_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("companies_workspace_domain_uq").on(t.workspaceId, sql`lower(${t.domain})`),
    index("companies_workspace_industry_idx").on(t.workspaceId, t.industry),
    index("companies_workspace_name_idx").on(t.workspaceId, t.name),
    check("companies_employee_count_chk", sql`${t.employeeCount} is null or ${t.employeeCount} >= 0`),
  ],
);

/**
 * Enrichment history: every attempt to enrich a company (Clay, Apollo, manual,
 * AI research), what changed, and whether it worked. Never overwritten.
 */
export const companyEnrichments = pgTable(
  "company_enrichments",
  {
    id: id(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    provider: enrichmentProvider("provider").notNull(),
    status: runStatus("status").notNull().default("pending"),
    /** Names of fields this run filled or changed, e.g. ["industry","employee_count"]. */
    fieldsUpdated: text("fields_updated").array().notNull().default(sql`'{}'::text[]`),
    /** Provider response kept for audit/debugging. */
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    errorMessage: text("error_message"),
    createdAt,
  },
  (t) => [index("company_enrichments_company_created_idx").on(t.companyId, t.createdAt.desc())],
);
