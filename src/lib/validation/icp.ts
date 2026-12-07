import { z } from "zod";

import { optionalText, requiredText } from "./common";

/** A list field: accepts an array or a comma/newline-separated string; trims, drops blanks, de-duplicates (case-insensitive). */
const tagList = (label: string) =>
  z.preprocess(
    (v) => {
      const items = typeof v === "string" ? v.split(/[,\n]/) : Array.isArray(v) ? v : v === undefined || v === null ? undefined : v;
      if (!Array.isArray(items)) return items;
      const seen = new Set<string>();
      return items
        .map((x) => (typeof x === "string" ? x.trim() : x))
        .filter((x) => {
          if (typeof x !== "string" || x === "") return false;
          const key = x.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
    },
    z.array(z.string().max(100, `${label}: each entry must be 100 characters or fewer`)).max(50, `${label}: at most 50 entries`),
  );

const employees = (label: string) =>
  z.preprocess(
    (v) => (v === "" || v === null ? null : typeof v === "string" ? Number(v.replace(/[,\s]/g, "")) : v),
    z.number({ error: `${label} must be a whole number` }).int(`${label} must be a whole number`).min(0, `${label} can't be negative`).max(10_000_000).nullable().optional(),
  );

const icpFields = {
  name: requiredText(100, "Profile name"),
  /** "Ideal customer description" in the UI. */
  description: optionalText(2000),
  targetIndustries: tagList("Target industries").optional(),
  targetLocations: tagList("Target locations").optional(),
  minEmployees: employees("Minimum employees"),
  maxEmployees: employees("Maximum employees"),
  targetJobTitles: tagList("Target job titles").optional(),
  targetSeniorities: tagList("Target seniorities").optional(),
  businessCharacteristics: tagList("Business characteristics").optional(),
  excludedIndustries: tagList("Excluded industries").optional(),
  excludedLocations: tagList("Excluded locations").optional(),
  exclusionCriteria: tagList("Exclusion criteria").optional(),
};

const rangeOk = (v: { minEmployees?: number | null; maxEmployees?: number | null }) =>
  v.minEmployees == null || v.maxEmployees == null || v.maxEmployees >= v.minEmployees;
const RANGE = { message: "Maximum employees must be greater than or equal to the minimum", path: ["maxEmployees"] };

export const icpCreateSchema = z.object(icpFields).strict().refine(rangeOk, RANGE);
export type IcpCreateInput = z.infer<typeof icpCreateSchema>;

export const icpUpdateSchema = z
  .object(icpFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "No fields to update", path: ["_form"] })
  .refine(rangeOk, RANGE);
export type IcpUpdateInput = z.infer<typeof icpUpdateSchema>;
