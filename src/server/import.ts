import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { companies, leads } from "@/db/schema";
import type { ParsedCsv } from "@/lib/csv";
import { leadDisplayName } from "@/lib/display";
import type { ColumnMapping } from "@/lib/import/fields";
import type { DuplicateStrategy, ImportResponse, ImportRowResult, ImportSummary } from "@/lib/import/types";
import { validateRows, type ImportCompany, type ImportLead, type ValidatedRow } from "@/lib/import/validate-rows";

import { activityInsert } from "./activities";
import { ConflictError, getPgError } from "./errors";

const CHUNK = 500; // rows per INSERT statement (keeps us far below Postgres' 65,535 parameter limit)

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type ExistingLead = { id: string; email: string | null; linkedinUrl: string | null; companyId: string | null } & ImportLead;

type PlannedRow = ValidatedRow & {
  action: ImportRowResult["action"];
  duplicateOfRow?: number;
  existing?: ExistingLead;
  companyId?: string | null;
};

type Plan = {
  rows: PlannedRow[];
  newCompanies: (ImportCompany & { id: string })[];
  companiesMatched: number;
};

const linkedinKey = (url: string) => url.toLowerCase().replace(/\/+$/, "");

/** Look up existing leads (by email, or LinkedIn URL when there's no email) in ONE workspace. */
async function findExistingLeads(workspaceId: string, rows: ValidatedRow[]): Promise<Map<string, ExistingLead>> {
  const emails = [...new Set(rows.flatMap((r) => (r.lead?.email ? [r.lead.email] : [])))];
  const linkedins = [...new Set(rows.flatMap((r) => (r.lead && !r.lead.email && r.lead.linkedinUrl ? [linkedinKey(r.lead.linkedinUrl)] : [])))];
  const db = getDb();
  const select = () =>
    db
      .select({
        id: leads.id,
        email: leads.email,
        linkedinUrl: leads.linkedinUrl,
        companyId: leads.companyId,
        firstName: leads.firstName,
        lastName: leads.lastName,
        jobTitle: leads.jobTitle,
        seniority: leads.seniority,
        phone: leads.phone,
        city: leads.city,
        country: leads.country,
        notes: leads.notes,
        status: leads.status,
      })
      .from(leads);

  const found = new Map<string, ExistingLead>();
  for (const part of chunks(emails, 1000)) {
    // lower(email) matches the (workspace_id, lower(email)) unique index.
    for (const l of await select().where(and(eq(leads.workspaceId, workspaceId), inArray(sql`lower(${leads.email})`, part)))) {
      found.set(`email:${l.email!.toLowerCase()}`, l);
    }
  }
  for (const part of chunks(linkedins, 1000)) {
    for (const l of await select().where(and(eq(leads.workspaceId, workspaceId), inArray(sql`lower(rtrim(${leads.linkedinUrl}, '/'))`, part)))) {
      found.set(`linkedin:${linkedinKey(l.linkedinUrl!)}`, l);
    }
  }
  return found;
}

/** Match companies by domain first, then by case-insensitive name. Existing companies are linked, never modified. */
async function findExistingCompanies(workspaceId: string, keys: ImportCompany[]): Promise<Map<string, string>> {
  const domains = [...new Set(keys.flatMap((c) => (c.domain ? [c.domain] : [])))];
  const names = [...new Set(keys.flatMap((c) => (!c.domain ? [c.name.toLowerCase()] : [])))];
  const db = getDb();
  const found = new Map<string, string>();
  for (const part of chunks(domains, 1000)) {
    const rows = await db
      .select({ id: companies.id, domain: companies.domain })
      .from(companies)
      .where(and(eq(companies.workspaceId, workspaceId), inArray(sql`lower(${companies.domain})`, part)));
    for (const c of rows) found.set(`domain:${c.domain!.toLowerCase()}`, c.id);
  }
  for (const part of chunks(names, 1000)) {
    const rows = await db
      .select({ id: companies.id, name: companies.name, createdAt: companies.createdAt })
      .from(companies)
      .where(and(eq(companies.workspaceId, workspaceId), inArray(sql`lower(${companies.name})`, part)))
      .orderBy(companies.createdAt);
    for (const c of rows) if (!found.has(`name:${c.name.toLowerCase()}`)) found.set(`name:${c.name.toLowerCase()}`, c.id);
  }
  return found;
}

const updatableFields = ["firstName", "lastName", "jobTitle", "seniority", "linkedinUrl", "phone", "city", "country", "notes", "status"] as const;

/** Fields the CSV would change on an existing lead ("update" strategy: non-empty CSV values win; blanks never erase). */
function leadChanges(existing: ExistingLead, incoming: ImportLead, companyId: string | null | undefined) {
  const changes: Partial<typeof leads.$inferInsert> = {};
  for (const key of updatableFields) {
    const value = incoming[key];
    if (value !== null && value !== existing[key]) (changes as Record<string, unknown>)[key] = value;
  }
  if (companyId && companyId !== existing.companyId) changes.companyId = companyId;
  return changes;
}

async function planImport(workspaceId: string, csv: ParsedCsv, mapping: ColumnMapping, strategy: DuplicateStrategy): Promise<Plan> {
  const validated = validateRows(csv, mapping);
  const [existingLeads, existingCompanies] = await Promise.all([
    findExistingLeads(workspaceId, validated),
    findExistingCompanies(workspaceId, validated.flatMap((r) => (r.lead && r.company ? [r.company] : []))),
  ]);

  const firstSeen = new Map<string, number>();
  const newCompanies = new Map<string, ImportCompany & { id: string }>();
  const matchedCompanies = new Set<string>();

  const rows: PlannedRow[] = validated.map((row) => {
    if (!row.lead) return { ...row, action: "invalid" };

    if (row.dedupeKey) {
      const earlier = firstSeen.get(row.dedupeKey);
      if (earlier !== undefined) return { ...row, action: "skip_duplicate", duplicateOfRow: earlier };
      firstSeen.set(row.dedupeKey, row.rowNumber);
    }

    let companyId: string | null = null;
    if (row.company) {
      companyId = existingCompanies.get(row.company.key) ?? null;
      if (companyId) matchedCompanies.add(companyId);
      else {
        const planned = newCompanies.get(row.company.key) ?? { ...row.company, id: uuidv7() };
        newCompanies.set(row.company.key, planned);
        companyId = planned.id;
      }
    }

    const existing = row.dedupeKey ? existingLeads.get(row.dedupeKey) : undefined;
    if (existing) {
      if (strategy === "skip") return { ...row, action: "skip_existing", existing, companyId };
      const hasChanges = Object.keys(leadChanges(existing, row.lead, companyId)).length > 0;
      return { ...row, action: hasChanges ? "update" : "skip_existing", existing, companyId };
    }
    return { ...row, action: "create", companyId };
  });

  // Only create companies that a create/update row actually uses.
  const used = new Set(rows.filter((r) => r.action === "create" || r.action === "update").map((r) => r.companyId));
  return {
    rows,
    newCompanies: [...newCompanies.values()].filter((c) => used.has(c.id)),
    companiesMatched: [...matchedCompanies].filter((id) => used.has(id)).length,
  };
}

function summarize(plan: Plan): ImportSummary {
  const count = (a: ImportRowResult["action"]) => plan.rows.filter((r) => r.action === a).length;
  return {
    totalRows: plan.rows.length,
    toCreate: count("create"),
    toUpdate: count("update"),
    skippedExisting: count("skip_existing"),
    skippedDuplicates: count("skip_duplicate"),
    invalid: count("invalid"),
    withWarnings: plan.rows.filter((r) => r.warnings.length > 0 && r.action !== "invalid").length,
    companiesToCreate: plan.newCompanies.length,
    companiesMatched: plan.companiesMatched,
  };
}

function rowResults(plan: Plan): ImportRowResult[] {
  return plan.rows.map((r) => ({
    rowNumber: r.rowNumber,
    action: r.action,
    name: r.lead ? leadDisplayName(r.lead) : r.raw.name || r.raw.email || "(empty)",
    email: r.lead?.email ?? (r.raw.email || null),
    company: r.company?.name ?? null,
    errors: r.errors,
    warnings: r.warnings,
    ...(r.duplicateOfRow ? { duplicateOfRow: r.duplicateOfRow } : {}),
  }));
}

/**
 * Validate and plan an import. With dryRun=false, also write it:
 * all companies, new leads, updates and the activity entry are saved in ONE
 * database transaction (Neon batch). Any failure → nothing is saved.
 */
export async function importLeadsCsv(
  workspaceId: string,
  params: { csv: ParsedCsv; mapping: ColumnMapping; strategy: DuplicateStrategy; fileName: string; dryRun: boolean },
): Promise<ImportResponse> {
  const plan = await planImport(workspaceId, params.csv, params.mapping, params.strategy);
  const summary = summarize(plan);
  const result: ImportResponse = { committed: false, fileName: params.fileName, summary, rows: rowResults(plan) };
  if (params.dryRun) return result;

  const db = getDb();
  const statements: BatchItem<"pg">[] = [];

  for (const part of chunks(plan.newCompanies)) {
    statements.push(
      db.insert(companies).values(
        part.map((c) => ({ id: c.id, workspaceId, name: c.name, domain: c.domain, website: c.website, industry: c.industry, employeeCount: c.employeeCount })),
      ),
    );
  }

  const creates = plan.rows.filter((r) => r.action === "create");
  for (const part of chunks(creates)) {
    statements.push(
      db.insert(leads).values(
        part.map((r) => ({
          ...r.lead!,
          workspaceId,
          companyId: r.companyId ?? null,
          source: "csv_import" as const,
          status: r.lead!.status ?? "new",
        })),
      ),
    );
  }

  for (const r of plan.rows.filter((row) => row.action === "update")) {
    statements.push(
      db
        .update(leads)
        .set(leadChanges(r.existing!, r.lead!, r.companyId))
        .where(and(eq(leads.id, r.existing!.id), eq(leads.workspaceId, workspaceId))),
    );
  }

  const parts = [`${summary.toCreate} created`];
  if (summary.toUpdate) parts.push(`${summary.toUpdate} updated`);
  const skipped = summary.skippedExisting + summary.skippedDuplicates;
  if (skipped) parts.push(`${skipped} skipped`);
  if (summary.invalid) parts.push(`${summary.invalid} invalid`);
  statements.push(
    activityInsert({
      workspaceId,
      type: "leads_imported",
      description: `Imported "${params.fileName}": ${parts.join(", ")}`,
      metadata: { fileName: params.fileName, strategy: params.strategy, ...summary },
    }),
  );

  try {
    await db.batch(statements as [BatchItem<"pg">, ...BatchItem<"pg">[]]);
  } catch (error) {
    if (getPgError(error)?.code === "23505") {
      throw new ConflictError("Some of these leads or companies were added by someone else while importing. Nothing was saved. Please validate and import again.");
    }
    throw error;
  }
  return { ...result, committed: true };
}

