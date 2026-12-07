import { z } from "zod";

import { DEFAULT_PAGE_SIZE, LEAD_SORTS, LEAD_SOURCES, LEAD_STATUSES, MAX_PAGE_SIZE, SCORE_FILTERS } from "@/lib/domain";

import { enumParam, intParam, optionalEmail, optionalText, optionalUrl, optionalUuid } from "./common";

const leadFields = {
  firstName: optionalText(100),
  lastName: optionalText(100),
  email: optionalEmail,
  jobTitle: optionalText(200),
  seniority: optionalText(100),
  linkedinUrl: optionalUrl,
  phone: optionalText(50),
  country: optionalText(100),
  city: optionalText(100),
  notes: optionalText(5000),
  companyId: optionalUuid,
  status: z.enum(LEAD_STATUSES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
};

/** Same rule as the database check `leads_identity_chk`, so users get a clear message first. */
const IDENTITY_MESSAGE = "Provide at least an email, LinkedIn URL, first name or last name";
const hasIdentity = (v: { email?: string | null; linkedinUrl?: string | null; firstName?: string | null; lastName?: string | null }) =>
  !!(v.email || v.linkedinUrl || v.firstName || v.lastName);

export const leadCreateSchema = z
  .object(leadFields)
  .strict()
  .refine(hasIdentity, { message: IDENTITY_MESSAGE, path: ["_form"] });
export type LeadCreateInput = z.infer<typeof leadCreateSchema>;

/** PATCH: every field optional; `null`/"" clears a field. The identity rule is re-checked against the merged row. */
export const leadUpdateSchema = z
  .object(leadFields)
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "No fields to update", path: ["_form"] });
export type LeadUpdateInput = z.infer<typeof leadUpdateSchema>;

export { hasIdentity as leadHasIdentity, IDENTITY_MESSAGE as LEAD_IDENTITY_MESSAGE };

export const leadListQuerySchema = z.object({
  search: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 200) : undefined), z.string().optional()),
  status: z.preprocess((v) => (v === "" || v === "all" ? undefined : v), z.enum(LEAD_STATUSES).optional().catch(undefined)),
  score: enumParam(SCORE_FILTERS, "any"),
  companyId: z.uuid().optional().catch(undefined),
  sort: enumParam(LEAD_SORTS, "created_desc"),
  page: intParam(1),
  pageSize: intParam(DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
});
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;
