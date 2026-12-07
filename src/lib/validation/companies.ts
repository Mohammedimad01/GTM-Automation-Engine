import { z } from "zod";

import { COMPANY_SORTS, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@/lib/domain";
import { normalizeDomain } from "@/lib/normalize";

import { enumParam, intParam, optionalDomain, optionalText, optionalUrl, requiredText } from "./common";

const employeeCount = z.preprocess(
  (v) => {
    if (v === "" || v === null || v === undefined) return v === undefined ? undefined : null;
    if (typeof v === "string") return Number(v.replace(/[,\s]/g, ""));
    return v;
  },
  z
    .number({ error: "Employee count must be a whole number" })
    .int("Employee count must be a whole number")
    .min(0, "Employee count can't be negative")
    .max(10_000_000)
    .nullable()
    .optional(),
);

const companyFields = {
  name: requiredText(200, "Company name"),
  domain: optionalDomain,
  website: optionalUrl,
  industry: optionalText(100),
  employeeCount,
  country: optionalText(100),
  city: optionalText(100),
  description: optionalText(5000),
  linkedinUrl: optionalUrl,
};

/** If no domain was given, derive it from the website (so duplicates are still caught). */
function deriveDomain<T extends { domain?: string | null; website?: string | null }>(v: T): T {
  if (!v.domain && v.website) return { ...v, domain: normalizeDomain(v.website) };
  return v;
}

export const companyCreateSchema = z.object(companyFields).strict().transform(deriveDomain);
export type CompanyCreateInput = z.infer<typeof companyCreateSchema>;

export const companyUpdateSchema = z
  .object(companyFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "No fields to update", path: ["_form"] });
export type CompanyUpdateInput = z.infer<typeof companyUpdateSchema>;

export const companyListQuerySchema = z.object({
  search: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 200) : undefined), z.string().optional()),
  industry: z.preprocess((v) => (typeof v === "string" && v.trim() && v !== "all" ? v.trim() : undefined), z.string().max(100).optional()),
  sort: enumParam(COMPANY_SORTS, "name_asc"),
  page: intParam(1),
  pageSize: intParam(DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
});
export type CompanyListQuery = z.infer<typeof companyListQuerySchema>;
