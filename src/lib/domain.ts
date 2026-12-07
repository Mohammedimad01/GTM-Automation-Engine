/**
 * Domain constants shared by client and server code. They mirror the Postgres
 * enums in src/db/schema/enums.ts; `domain.test.ts` fails if they drift apart.
 * (Kept separate so client bundles don't pull in Drizzle.)
 */

export const LEAD_STATUSES = [
  "new",
  "enriched",
  "qualified",
  "disqualified",
  "contacted",
  "engaged",
  "meeting_booked",
  "won",
  "lost",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_SOURCES = ["manual", "csv_import", "apollo", "clay", "hubspot", "n8n", "api"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const FIT_CATEGORIES = ["high_fit", "medium_fit", "low_fit", "not_a_fit"] as const;
export type FitCategory = (typeof FIT_CATEGORIES)[number];

/** Statuses that mean "passed qualification" (qualified or further down the funnel). */
export const QUALIFIED_STATUSES = [
  "qualified",
  "contacted",
  "engaged",
  "meeting_booked",
  "won",
] as const satisfies readonly LeadStatus[];

export const leadStatusLabels: Record<LeadStatus, string> = {
  new: "New",
  enriched: "Enriched",
  qualified: "Qualified",
  disqualified: "Disqualified",
  contacted: "Contacted",
  engaged: "Engaged",
  meeting_booked: "Meeting booked",
  won: "Won",
  lost: "Lost",
};

export const leadSourceLabels: Record<LeadSource, string> = {
  manual: "Manual",
  csv_import: "CSV import",
  apollo: "Apollo",
  clay: "Clay",
  hubspot: "HubSpot",
  n8n: "n8n",
  api: "API",
};

/** Display names for the fit_category enum (score bands: 80–100, 60–79, 40–59, 0–39 by default). */
export const fitCategoryLabels: Record<FitCategory, string> = {
  high_fit: "High fit",
  medium_fit: "Potential fit",
  low_fit: "Low fit",
  not_a_fit: "Poor fit",
};

/** Lead sort options exposed in the UI and API. */
export const LEAD_SORTS = ["created_desc", "created_asc", "score_desc", "score_asc"] as const;
export type LeadSort = (typeof LEAD_SORTS)[number];

/** ICP score filter buckets. `unscored` = not yet qualified by AI. */
export const SCORE_FILTERS = ["any", "80-100", "60-79", "40-59", "0-39", "unscored"] as const;
export type ScoreFilter = (typeof SCORE_FILTERS)[number];

export const scoreFilterLabels: Record<ScoreFilter, string> = {
  any: "Any score",
  "80-100": "80–100",
  "60-79": "60–79",
  "40-59": "40–59",
  "0-39": "0–39",
  unscored: "Not scored",
};

export const COMPANY_SORTS = ["name_asc", "created_desc", "leads_desc"] as const;
export type CompanySort = (typeof COMPANY_SORTS)[number];

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
