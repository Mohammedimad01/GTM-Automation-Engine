import { z } from "zod";

import { LEAD_STATUSES, leadStatusLabels, type LeadStatus } from "@/lib/domain";
import type { ParsedCsv } from "@/lib/csv";
import { normalizeDomain, parseEmployeeCount } from "@/lib/normalize";
import { optionalEmail, optionalText, optionalUrl } from "@/lib/validation/common";

import type { ColumnMapping, ImportField } from "./fields";

export type ImportLead = {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  jobTitle: string | null;
  seniority: string | null;
  linkedinUrl: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  notes: string | null;
  status: LeadStatus | null;
};

export type ImportCompany = {
  /** Match key: "domain:acme.com" or "name:acme corp". */
  key: string;
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  employeeCount: number | null;
};

export type ValidatedRow = {
  /** Line number in the file (header = line 1), so users can find the row in Excel. */
  rowNumber: number;
  lead: ImportLead | null;
  company: ImportCompany | null;
  errors: string[];
  warnings: string[];
  /** Duplicate key: "email:…" or "linkedin:…"; null if neither is present. */
  dedupeKey: string | null;
  /** Raw name/email from the file, so invalid rows can still be recognized in the review. */
  raw: { name: string; email: string };
};

const leadSchema = z.object({
  firstName: optionalText(100),
  lastName: optionalText(100),
  email: optionalEmail,
  jobTitle: optionalText(200),
  seniority: optionalText(100),
  linkedinUrl: optionalUrl,
  phone: optionalText(50),
  city: optionalText(100),
  country: optionalText(100),
  notes: optionalText(5000),
});

const fieldLabels: Record<string, string> = {
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  jobTitle: "Job title",
  seniority: "Seniority",
  linkedinUrl: "LinkedIn URL",
  phone: "Phone",
  city: "City",
  country: "Country",
  notes: "Notes",
};

/** Accepts status keys ("meeting_booked") or labels ("Meeting booked"), any casing. */
const statusByName = new Map<string, LeadStatus>(
  LEAD_STATUSES.flatMap((s) => [
    [s, s],
    [leadStatusLabels[s].toLowerCase(), s],
  ]),
);

function cell(row: string[], mapping: ColumnMapping, field: ImportField): string {
  const index = mapping[field];
  return index === undefined ? "" : (row[index] ?? "").trim();
}

export function validateRow(row: string[], rowNumber: number, mapping: ColumnMapping, columnCount: number): ValidatedRow {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (row.length > columnCount && row.slice(columnCount).some((c) => c.trim() !== "")) {
    errors.push(`Row has ${row.length} columns but the header has ${columnCount}. Check for unquoted commas.`);
  }

  let firstName = cell(row, mapping, "firstName");
  let lastName = cell(row, mapping, "lastName");
  const full = cell(row, mapping, "fullName");
  if (full && !firstName && !lastName) {
    const [first, ...rest] = full.split(/\s+/);
    firstName = first;
    lastName = rest.join(" ");
  }

  const parsed = leadSchema.safeParse({
    firstName,
    lastName,
    email: cell(row, mapping, "email"),
    jobTitle: cell(row, mapping, "jobTitle"),
    seniority: cell(row, mapping, "seniority"),
    linkedinUrl: cell(row, mapping, "linkedinUrl"),
    phone: cell(row, mapping, "phone"),
    city: cell(row, mapping, "city"),
    country: cell(row, mapping, "country"),
    notes: cell(row, mapping, "notes"),
  });

  let lead: ImportLead | null = null;
  if (!parsed.success) {
    for (const issue of parsed.error.issues) errors.push(`${fieldLabels[String(issue.path[0])] ?? issue.path[0]}: ${issue.message}`);
  } else {
    const v = parsed.data;
    const rawStatus = cell(row, mapping, "status");
    let status: LeadStatus | null = null;
    if (rawStatus) {
      status = statusByName.get(rawStatus.toLowerCase().replace(/_/g, " ")) ?? statusByName.get(rawStatus.toLowerCase()) ?? null;
      if (!status) errors.push(`Status: "${rawStatus}" is not a valid status`);
    }
    lead = {
      firstName: v.firstName ?? null,
      lastName: v.lastName ?? null,
      email: v.email ?? null,
      jobTitle: v.jobTitle ?? null,
      seniority: v.seniority ?? null,
      linkedinUrl: v.linkedinUrl ?? null,
      phone: v.phone ?? null,
      city: v.city ?? null,
      country: v.country ?? null,
      notes: v.notes ?? null,
      status,
    };
    if (!lead.email && !lead.linkedinUrl && !lead.firstName && !lead.lastName) {
      errors.push("Missing identity: provide an email, LinkedIn URL or name");
    }
  }

  // Company fields: problems here are warnings (the value is skipped), not row errors.
  let company: ImportCompany | null = null;
  const companyName = cell(row, mapping, "companyName").slice(0, 200);
  const rawDomain = cell(row, mapping, "companyDomain");
  const rawWebsite = cell(row, mapping, "companyWebsite");
  let domain = rawDomain ? normalizeDomain(rawDomain) : null;
  if (rawDomain && !domain) warnings.push(`Company domain "${rawDomain}" is not a valid domain and was ignored`);
  let website: string | null = null;
  if (rawWebsite) {
    const site = optionalUrl.safeParse(rawWebsite);
    if (site.success && site.data) {
      website = site.data;
      domain ??= normalizeDomain(site.data);
    } else warnings.push(`Company website "${rawWebsite}" is not a valid URL and was ignored`);
  }
  const rawEmployees = cell(row, mapping, "companyEmployees");
  const employeeCount = rawEmployees ? parseEmployeeCount(rawEmployees) : null;
  if (rawEmployees && employeeCount === null) warnings.push(`Employee count "${rawEmployees}" is not a whole number and was ignored`);

  if (companyName || domain) {
    company = {
      key: domain ? `domain:${domain}` : `name:${companyName.toLowerCase()}`,
      name: companyName || domain!,
      domain,
      website,
      industry: cell(row, mapping, "companyIndustry").slice(0, 100) || null,
      employeeCount,
    };
  }

  const dedupeKey = lead?.email ? `email:${lead.email}` : lead?.linkedinUrl ? `linkedin:${lead.linkedinUrl.toLowerCase().replace(/\/+$/, "")}` : null;
  const raw = { name: [firstName, lastName].filter(Boolean).join(" ").slice(0, 200), email: cell(row, mapping, "email").slice(0, 320) };
  return { rowNumber, lead: errors.length ? null : lead, company, errors, warnings, dedupeKey, raw };
}

export function validateRows(csv: ParsedCsv, mapping: ColumnMapping): ValidatedRow[] {
  return csv.rows.map((row, i) => validateRow(row, i + 2, mapping, csv.headers.length));
}
