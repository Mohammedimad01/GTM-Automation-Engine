import "server-only";

import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { companies, leads } from "@/db/schema";
import { leadDisplayName } from "@/lib/display";
import { leadStatusLabels, type LeadSort, type ScoreFilter } from "@/lib/domain";
import { escapeLike } from "@/lib/normalize";
import type { LeadCreateInput, LeadListQuery, LeadUpdateInput } from "@/lib/validation/leads";
import { LEAD_IDENTITY_MESSAGE, leadHasIdentity } from "@/lib/validation/leads";

import { activityInsert } from "./activities";
import { NotFoundError, ValidationError } from "./errors";

const leadColumns = {
  id: leads.id,
  firstName: leads.firstName,
  lastName: leads.lastName,
  email: leads.email,
  jobTitle: leads.jobTitle,
  seniority: leads.seniority,
  linkedinUrl: leads.linkedinUrl,
  phone: leads.phone,
  country: leads.country,
  city: leads.city,
  notes: leads.notes,
  source: leads.source,
  status: leads.status,
  icpScore: leads.icpScore,
  fitCategory: leads.fitCategory,
  qualifiedAt: leads.qualifiedAt,
  companyId: leads.companyId,
  createdAt: leads.createdAt,
  updatedAt: leads.updatedAt,
};

type LeadRow = {
  [K in keyof typeof leadColumns]: (typeof leadColumns)[K]["_"]["notNull"] extends true
    ? (typeof leadColumns)[K]["_"]["data"]
    : (typeof leadColumns)[K]["_"]["data"] | null;
};

export type Lead = LeadRow & {
  company: { id: string; name: string; domain: string | null; industry: string | null } | null;
};

/** Left-join the company, but only if it is in the same workspace (defense in depth). */
function joinCompany(workspaceId: string) {
  return and(eq(companies.id, leads.companyId), eq(companies.workspaceId, workspaceId));
}

function selectLeads() {
  return getDb()
    .select({
      ...leadColumns,
      companyName: companies.name,
      companyDomain: companies.domain,
      companyIndustry: companies.industry,
      companyRefId: companies.id,
    })
    .from(leads);
}

function toLead(row: LeadRow & { companyName: string | null; companyDomain: string | null; companyIndustry: string | null; companyRefId: string | null }): Lead {
  const { companyName, companyDomain, companyIndustry, companyRefId, ...lead } = row;
  return {
    ...lead,
    company: companyRefId && companyName ? { id: companyRefId, name: companyName, domain: companyDomain, industry: companyIndustry } : null,
  };
}

function scoreCondition(filter: ScoreFilter): SQL | undefined {
  switch (filter) {
    case "unscored":
      return isNull(leads.icpScore);
    case "any":
      return undefined;
    default: {
      const [min, max] = filter.split("-").map(Number);
      return sql`${leads.icpScore} between ${min} and ${max}`;
    }
  }
}

function orderBy(sort: LeadSort): SQL[] {
  switch (sort) {
    case "created_asc":
      return [asc(leads.createdAt), asc(leads.id)];
    case "score_desc":
      return [sql`${leads.icpScore} desc nulls last`, desc(leads.createdAt), desc(leads.id)];
    case "score_asc":
      return [sql`${leads.icpScore} asc nulls last`, desc(leads.createdAt), desc(leads.id)];
    default:
      return [desc(leads.createdAt), desc(leads.id)];
  }
}

export type LeadListResult = { items: Lead[]; total: number; page: number; pageSize: number };

/** Search, filter, sort and paginate leads of ONE workspace. Rows and total come from one round trip. */
export async function listLeads(workspaceId: string, query: LeadListQuery): Promise<LeadListResult> {
  const conditions: (SQL | undefined)[] = [eq(leads.workspaceId, workspaceId)];
  if (query.status) conditions.push(eq(leads.status, query.status));
  if (query.companyId) conditions.push(eq(leads.companyId, query.companyId));
  conditions.push(scoreCondition(query.score));
  if (query.search) {
    const pattern = `%${escapeLike(query.search)}%`;
    conditions.push(
      or(
        ilike(sql`concat_ws(' ', ${leads.firstName}, ${leads.lastName})`, pattern),
        ilike(leads.email, pattern),
        ilike(companies.name, pattern),
      ),
    );
  }
  const where = and(...conditions);

  const db = getDb();
  const [rows, [{ total }]] = await db.batch([
    selectLeads()
      .leftJoin(companies, joinCompany(workspaceId))
      .where(where)
      .orderBy(...orderBy(query.sort))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(leads).leftJoin(companies, joinCompany(workspaceId)).where(where),
  ]);

  return { items: rows.map(toLead), total, page: query.page, pageSize: query.pageSize };
}

export async function getLead(workspaceId: string, id: string): Promise<Lead | null> {
  const [row] = await selectLeads()
    .leftJoin(companies, joinCompany(workspaceId))
    .where(and(eq(leads.id, id), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  return row ? toLead(row) : null;
}

/**
 * A foreign key only proves the company EXISTS. This proves it belongs to the
 * same workspace, closing the cross-workspace gap found in the Phase 2 review.
 */
export async function assertCompanyInWorkspace(workspaceId: string, companyId: string): Promise<void> {
  const [row] = await getDb()
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)))
    .limit(1);
  if (!row) throw new ValidationError("Company not found in this workspace", { companyId: "Company not found in this workspace" });
}

export async function createLead(workspaceId: string, input: LeadCreateInput): Promise<Lead> {
  if (input.companyId) await assertCompanyInWorkspace(workspaceId, input.companyId);

  const id = uuidv7();
  const name = leadDisplayName({ firstName: input.firstName ?? null, lastName: input.lastName ?? null, email: input.email ?? null, linkedinUrl: input.linkedinUrl ?? null });

  // One transaction: the lead and its activity entry are saved together or not at all.
  await getDb().batch([
    getDb()
      .insert(leads)
      .values({ ...input, id, workspaceId, source: input.source ?? "manual", status: input.status ?? "new" }),
    activityInsert({
      workspaceId,
      leadId: id,
      companyId: input.companyId ?? null,
      type: "lead_created",
      description: `Lead "${name}" was created`,
      metadata: { source: input.source ?? "manual" },
    }),
  ]);

  const lead = await getLead(workspaceId, id);
  if (!lead) throw new Error("Lead was created but could not be read back");
  return lead;
}

const editableKeys = [
  "firstName",
  "lastName",
  "email",
  "jobTitle",
  "seniority",
  "linkedinUrl",
  "phone",
  "country",
  "city",
  "notes",
  "companyId",
  "status",
  "source",
] as const satisfies readonly (keyof LeadUpdateInput)[];

export async function updateLead(workspaceId: string, id: string, patch: LeadUpdateInput): Promise<Lead> {
  const existing = await getLead(workspaceId, id);
  if (!existing) throw new NotFoundError("Lead");

  const changes: LeadUpdateInput = {};
  for (const key of editableKeys) {
    if (patch[key] !== undefined && patch[key] !== existing[key]) {
      (changes as Record<string, unknown>)[key] = patch[key];
    }
  }
  if (Object.keys(changes).length === 0) return existing;

  if (changes.companyId) await assertCompanyInWorkspace(workspaceId, changes.companyId);
  if (!leadHasIdentity({ ...existing, ...changes })) {
    throw new ValidationError(LEAD_IDENTITY_MESSAGE, { _form: LEAD_IDENTITY_MESSAGE });
  }

  const statusChanged = changes.status !== undefined;
  const name = leadDisplayName({ ...existing, ...changes });

  await getDb().batch([
    getDb()
      .update(leads)
      .set(changes)
      .where(and(eq(leads.id, id), eq(leads.workspaceId, workspaceId))),
    activityInsert({
      workspaceId,
      leadId: id,
      companyId: changes.companyId !== undefined ? changes.companyId : existing.companyId,
      type: statusChanged ? "lead_status_changed" : "lead_updated",
      description: statusChanged
        ? `Lead "${name}" moved from ${leadStatusLabels[existing.status]} to ${leadStatusLabels[changes.status!]}`
        : `Lead "${name}" was updated`,
      metadata: { changedFields: Object.keys(changes), ...(statusChanged ? { from: existing.status, to: changes.status } : {}) },
    }),
  ]);

  const lead = await getLead(workspaceId, id);
  if (!lead) throw new NotFoundError("Lead");
  return lead;
}

export async function deleteLead(workspaceId: string, id: string): Promise<{ id: string }> {
  const existing = await getLead(workspaceId, id);
  if (!existing) throw new NotFoundError("Lead");

  const name = leadDisplayName(existing);
  // Activity first, then delete: the FK turns activities.lead_id into NULL, so history survives.
  await getDb().batch([
    activityInsert({
      workspaceId,
      leadId: null,
      companyId: existing.companyId,
      type: "lead_deleted",
      description: `Lead "${name}" was deleted`,
      metadata: { leadId: id, email: existing.email },
    }),
    getDb()
      .delete(leads)
      .where(and(eq(leads.id, id), eq(leads.workspaceId, workspaceId))),
  ]);
  return { id };
}
