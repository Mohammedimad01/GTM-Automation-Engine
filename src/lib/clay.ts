import { normalizeDomain, normalizeUrl } from "@/lib/normalize";

/**
 * Clay "Enrich Company" contract, based on live responses observed on
 * 2026-12-07 (see docs/INTEGRATIONS.md → Clay → Returned fields).
 * Everything is optional and validated: Clay data is third-party data.
 */

/** Credits observed per company for the Clay-managed "Enrich Company" function (2 live runs, 0.5 each). Clay pricing may change. */
export const CLAY_COMPANY_CREDIT_ESTIMATE = 0.5;
/** Default Clay-managed function ids (observed in the connected workspace). Override with env vars. */
export const DEFAULT_CLAY_ENRICH_COMPANY_ROUTINE = "function:t_0tpnwb4js9WwmuSc6Zm";
export const DEFAULT_CLAY_ENRICH_PERSON_ROUTINE = "function:t_0tpnwb4zcjNzoUE5Qnj";
/** Input names the Clay functions expect (confirmed for Enrich Company by the API's validation message). */
export const CLAY_COMPANY_INPUT = "Company Identifier";
export const CLAY_PERSON_INPUTS = { linkedin: "Professional Profile URL", email: "Email" } as const;

/** Company fields Clay can fill. */
export const ENRICHABLE_COMPANY_FIELDS = ["domain", "website", "industry", "employeeCount", "city", "country", "description", "linkedinUrl"] as const;
export type EnrichableCompanyField = (typeof ENRICHABLE_COMPANY_FIELDS)[number];
export type EnrichableCompanyValues = { [K in EnrichableCompanyField]: K extends "employeeCount" ? number | null : string | null };

/** Extra Clay signals that have no column; kept in the enrichment payload and shown to the AI as third-party facts. */
export type ClayCompanyFacts = {
  sizeRange: string | null;
  annualRevenueRange: string | null;
  fundingRange: string | null;
  founded: number | null;
  companyType: string | null;
  businessType: string[];
  tags: string[];
  businessStage: string | null;
  revenueStreams: string[];
  lastRefresh: string | null;
};

export type MappedClayCompany = { fields: Partial<EnrichableCompanyValues>; facts: ClayCompanyFacts; warnings: string[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 100)).slice(0, 10) : [];

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
/** "US" → "United States"; non-ISO values are kept as given. */
export function countryName(value: string): string {
  if (/^[A-Za-z]{2}$/.test(value)) {
    try {
      return regionNames.of(value.toUpperCase()) ?? value;
    } catch {
      return value;
    }
  }
  return value;
}

/** Clay wraps the function output under the function's name, e.g. { "Enrich Company": {...} }. */
export function unwrapClayResult(result: unknown): Obj | null {
  if (!isObj(result)) return null;
  const values = Object.values(result);
  if (values.length === 1 && isObj(values[0])) return values[0];
  return result;
}

export function mapClayCompany(result: unknown): MappedClayCompany {
  const r = unwrapClayResult(result) ?? {};
  const warnings: string[] = [];
  const fields: Partial<EnrichableCompanyValues> = {};

  const domain = typeof r.domain === "string" ? normalizeDomain(r.domain) : null;
  if (domain) fields.domain = domain;
  else if (r.domain) warnings.push(`Ignored invalid domain "${String(r.domain).slice(0, 80)}"`);

  const website = str(r.website, 2048);
  if (website && /^https?:\/\//i.test(normalizeUrl(website))) fields.website = normalizeUrl(website);

  const linkedin = str(r.url, 2048);
  if (linkedin && /linkedin\.com\//i.test(linkedin)) fields.linkedinUrl = normalizeUrl(linkedin);

  const industry = str(r.industry, 100);
  if (industry) fields.industry = industry;

  if (typeof r.employee_count === "number" && Number.isInteger(r.employee_count) && r.employee_count >= 0 && r.employee_count <= 10_000_000) {
    fields.employeeCount = r.employee_count;
  } else if (r.employee_count != null) warnings.push("Ignored a non-numeric employee count");

  const hq = Array.isArray(r.structured_locations) ? (r.structured_locations.find((l) => isObj(l) && l.is_headquarters) as Obj | undefined) : undefined;
  const city = str(hq?.city, 100) ?? str(typeof r.locality === "string" ? r.locality.split(",")[0] : null, 100);
  if (city) fields.city = city;
  const country = str(hq?.country_iso, 100) ?? str(r.country, 100);
  if (country) fields.country = countryName(country).slice(0, 100);

  const description = str(r.description, 5000);
  if (description) fields.description = description;

  const derived = isObj(r.derived_datapoints) ? r.derived_datapoints : {};
  const tags = typeof derived.pattern_tags === "string" ? derived.pattern_tags.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 10) : [];

  return {
    fields,
    warnings,
    facts: {
      sizeRange: str(r.size, 100),
      annualRevenueRange: str(r.annual_revenue, 100),
      fundingRange: str(r.total_funding_amount_range_usd, 100),
      founded: typeof r.founded === "number" && r.founded > 1800 && r.founded < 2100 ? r.founded : null,
      companyType: str(r.type, 100),
      businessType: strList(derived.business_type),
      tags,
      businessStage: str(derived.business_stage, 100),
      revenueStreams: strList(derived.revenue_streams),
      lastRefresh: str(r.last_refresh, 50),
    },
  };
}

export type EnrichmentPlan = {
  changes: Partial<EnrichableCompanyValues>;
  /** Fields that were empty and are now filled. */
  filled: EnrichableCompanyField[];
  /** Fields where Clay had a different value but the existing value was kept (overwrite off). */
  kept: EnrichableCompanyField[];
  /** Fields replaced because overwrite was requested. */
  overwritten: EnrichableCompanyField[];
};

const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/**
 * Decide what to write. Default: only fill EMPTY fields, never replace
 * existing (possibly manually entered) values. overwrite=true replaces them.
 */
export function planEnrichment(current: Partial<Record<EnrichableCompanyField, unknown>>, mapped: Partial<EnrichableCompanyValues>, overwrite = false): EnrichmentPlan {
  const plan: EnrichmentPlan = { changes: {}, filled: [], kept: [], overwritten: [] };
  for (const field of ENRICHABLE_COMPANY_FIELDS) {
    const next = mapped[field];
    if (next === undefined || next === null) continue;
    const existing = current[field];
    if (isEmpty(existing)) {
      (plan.changes as Record<string, unknown>)[field] = next;
      plan.filled.push(field);
    } else if (String(existing).toLowerCase() !== String(next).toLowerCase()) {
      if (overwrite) {
        (plan.changes as Record<string, unknown>)[field] = next;
        plan.overwritten.push(field);
      } else plan.kept.push(field);
    }
  }
  return plan;
}

type IcpNeeds = {
  targetIndustries: string[];
  excludedIndustries: string[];
  minEmployees: number | null;
  maxEmployees: number | null;
  targetLocations: string[];
  excludedLocations: string[];
  businessCharacteristics: string[];
};

/**
 * Important company data that is missing. With an ICP, only fields the ICP
 * actually uses count, so enrichment (and credits) are only spent when needed.
 */
export function missingCompanyData(company: { industry: string | null; employeeCount: number | null; country: string | null; city: string | null; description: string | null }, icp?: IcpNeeds | null): string[] {
  const missing: string[] = [];
  const uses = (cond: boolean) => !icp || cond;
  if (!company.industry && uses(icp ? icp.targetIndustries.length + icp.excludedIndustries.length > 0 : true)) missing.push("industry");
  if (company.employeeCount == null && uses(icp ? icp.minEmployees !== null || icp.maxEmployees !== null : true)) missing.push("employee count");
  if (!company.country && !company.city && uses(icp ? icp.targetLocations.length + icp.excludedLocations.length > 0 : true)) missing.push("location");
  if (!company.description && uses(icp ? icp.businessCharacteristics.length > 0 : true)) missing.push("description");
  return missing;
}

/* ---------------------------------------------------------------------------
 * Person enrichment (Clay "Enrich Person"). NOT yet verified against a live
 * response, so mapping is defensive: several likely key names are accepted,
 * every value is validated, and the raw result is stored for review.
 * Contact details (emails, phone numbers) are deliberately never imported.
 * ------------------------------------------------------------------------- */

export const ENRICHABLE_LEAD_FIELDS = ["jobTitle", "linkedinUrl", "city", "country"] as const;
export type EnrichableLeadField = (typeof ENRICHABLE_LEAD_FIELDS)[number];
export type MappedClayPerson = { fields: Partial<Record<EnrichableLeadField, string>>; facts: { headline: string | null; currentCompany: string | null }; warnings: string[] };

const firstStr = (r: Obj, keys: string[], max: number) => {
  for (const k of keys) {
    const v = str(r[k], max);
    if (v) return v;
  }
  return null;
};

export function mapClayPerson(result: unknown): MappedClayPerson {
  const r = unwrapClayResult(result) ?? {};
  const warnings: string[] = [];
  const fields: MappedClayPerson["fields"] = {};

  const experiences = [r.latest_experience, ...(Array.isArray(r.experience) ? r.experience : []), ...(Array.isArray(r.experiences) ? r.experiences : [])].filter(isObj);
  const current = experiences.find((e) => e.is_current === true || e.end_date == null) ?? experiences[0];

  const title = firstStr(r, ["title", "job_title", "jobTitle"], 200) ?? (current ? firstStr(current, ["title", "job_title"], 200) : null);
  if (title) fields.jobTitle = title;

  const url = firstStr(r, ["url", "linkedin_url", "profile_url", "linkedinUrl"], 2048);
  if (url && /linkedin\.com\/in\//i.test(url)) fields.linkedinUrl = normalizeUrl(url);
  else if (url) warnings.push("Ignored a profile URL that is not a LinkedIn person profile");

  const location = firstStr(r, ["location_name", "location", "locality"], 200);
  const parts = location ? location.split(",").map((p) => p.trim()).filter(Boolean) : [];
  const city = firstStr(r, ["city"], 100) ?? (parts.length >= 2 ? parts[0].slice(0, 100) : null);
  if (city) fields.city = city;
  const country = firstStr(r, ["country", "country_iso", "country_code"], 100) ?? (parts.length ? parts[parts.length - 1].slice(0, 100) : null);
  if (country) fields.country = countryName(country).slice(0, 100);

  return {
    fields,
    warnings,
    facts: { headline: firstStr(r, ["headline"], 300), currentCompany: (current ? firstStr(current, ["company", "company_name"], 200) : null) ?? firstStr(r, ["company", "company_name"], 200) },
  };
}

/** Fill empty lead fields only (manual values are never overwritten for people). */
export function planLeadEnrichment(current: Partial<Record<EnrichableLeadField, string | null>>, mapped: MappedClayPerson["fields"]) {
  const changes: Partial<Record<EnrichableLeadField, string>> = {};
  const kept: EnrichableLeadField[] = [];
  for (const f of ENRICHABLE_LEAD_FIELDS) {
    const next = mapped[f];
    if (!next) continue;
    if (current[f]) {
      if (current[f] !== next) kept.push(f);
    } else changes[f] = next;
  }
  return { changes, filled: Object.keys(changes) as EnrichableLeadField[], kept };
}
