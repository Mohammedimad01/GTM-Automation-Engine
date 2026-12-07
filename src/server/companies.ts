import "server-only";

import { and, asc, count, desc, eq, ilike, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { companies, companyEnrichments, leads } from "@/db/schema";
import type { CompanySort } from "@/lib/domain";
import { escapeLike } from "@/lib/normalize";
import type { CompanyCreateInput, CompanyListQuery, CompanyUpdateInput } from "@/lib/validation/companies";

import { activityInsert } from "./activities";
import { NotFoundError } from "./errors";

export type CompanyOption = { id: string; name: string };

export type Company = typeof companies.$inferSelect & { leadCount: number };

/** Lightweight id/name list for pickers (e.g. the lead form's company select). */
export async function listCompanyOptions(workspaceId: string, limit = 1000): Promise<CompanyOption[]> {
  return getDb()
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(eq(companies.workspaceId, workspaceId))
    .orderBy(asc(companies.name))
    .limit(limit);
}

/** Per-company lead counts, scoped to the workspace. */
function leadCounts(workspaceId: string) {
  return getDb()
    .select({ companyId: leads.companyId, n: count().as("n") })
    .from(leads)
    .where(and(eq(leads.workspaceId, workspaceId), isNotNull(leads.companyId)))
    .groupBy(leads.companyId)
    .as("lead_counts");
}

function selectCompanies(workspaceId: string) {
  const lc = leadCounts(workspaceId);
  return {
    lc,
    query: getDb()
      .select({ company: companies, leadCount: sql<number>`coalesce(${lc.n}, 0)::int` })
      .from(companies)
      .leftJoin(lc, eq(lc.companyId, companies.id)),
  };
}

function orderBy(sort: CompanySort, leadCountCol: SQL): SQL[] {
  switch (sort) {
    case "created_desc":
      return [desc(companies.createdAt), desc(companies.id)];
    case "leads_desc":
      return [sql`${leadCountCol} desc`, asc(companies.name), asc(companies.id)];
    default:
      return [asc(sql`lower(${companies.name})`), asc(companies.id)];
  }
}

export type CompanyListResult = { items: Company[]; total: number; page: number; pageSize: number };

export async function listCompanies(workspaceId: string, query: CompanyListQuery): Promise<CompanyListResult> {
  const conditions: (SQL | undefined)[] = [eq(companies.workspaceId, workspaceId)];
  if (query.industry) conditions.push(sql`lower(${companies.industry}) = lower(${query.industry})`);
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    conditions.push(or(ilike(companies.name, pattern), ilike(companies.domain, pattern)));
  }
  const where = and(...conditions);
  const { lc, query: base } = selectCompanies(workspaceId);

  const db = getDb();
  const [rows, [{ total }]] = await db.batch([
    base
      .where(where)
      .orderBy(...orderBy(query.sort, sql`coalesce(${lc.n}, 0)`))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(companies).where(where),
  ]);
  return { items: rows.map((r) => ({ ...r.company, leadCount: r.leadCount })), total, page: query.page, pageSize: query.pageSize };
}

/** Distinct industries in use, for the industry filter. */
export async function listIndustries(workspaceId: string): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ industry: companies.industry })
    .from(companies)
    .where(and(eq(companies.workspaceId, workspaceId), isNotNull(companies.industry)))
    .orderBy(asc(companies.industry));
  return rows.map((r) => r.industry!).filter(Boolean);
}

export async function getCompany(workspaceId: string, id: string): Promise<Company | null> {
  const { query } = selectCompanies(workspaceId);
  const [row] = await query.where(and(eq(companies.id, id), eq(companies.workspaceId, workspaceId))).limit(1);
  return row ? { ...row.company, leadCount: row.leadCount } : null;
}

export async function createCompany(workspaceId: string, input: CompanyCreateInput): Promise<Company> {
  const id = uuidv7();
  await getDb().batch([
    getDb().insert(companies).values({ ...input, id, workspaceId }),
    activityInsert({
      workspaceId,
      companyId: id,
      type: "company_created",
      description: `Company "${input.name}" was created`,
      metadata: { domain: input.domain ?? null },
    }),
  ]);
  const company = await getCompany(workspaceId, id);
  if (!company) throw new Error("Company was created but could not be read back");
  return company;
}

/**
 * Note: the activity_type enum has no "company_updated"/"company_deleted"
 * values, so these changes are not written to the activity feed (adding them
 * needs a migration; see docs/DATABASE.md).
 */
export async function updateCompany(workspaceId: string, id: string, patch: CompanyUpdateInput): Promise<Company> {
  const result = await getDb()
    .update(companies)
    .set(patch)
    .where(and(eq(companies.id, id), eq(companies.workspaceId, workspaceId)))
    .returning({ id: companies.id });
  if (result.length === 0) throw new NotFoundError("Company");
  return (await getCompany(workspaceId, id))!;
}

/** Deletes the company. Its leads are KEPT and unlinked (FK ON DELETE SET NULL); enrichment history is removed (CASCADE). */
export async function deleteCompany(workspaceId: string, id: string): Promise<{ id: string; unlinkedLeads: number }> {
  const existing = await getCompany(workspaceId, id);
  if (!existing) throw new NotFoundError("Company");
  await getDb()
    .delete(companies)
    .where(and(eq(companies.id, id), eq(companies.workspaceId, workspaceId)));
  return { id, unlinkedLeads: existing.leadCount };
}

export type EnrichmentRun = typeof companyEnrichments.$inferSelect;

export async function listEnrichments(workspaceId: string, companyId: string, limit = 20): Promise<EnrichmentRun[]> {
  const rows = await getDb()
    .select({ run: companyEnrichments })
    .from(companyEnrichments)
    .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
    .where(and(eq(companyEnrichments.companyId, companyId), eq(companies.workspaceId, workspaceId)))
    .orderBy(desc(companyEnrichments.createdAt))
    .limit(limit);
  return rows.map((r) => r.run);
}
