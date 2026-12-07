import { z } from "zod";

import { emptyToNull, normalizeDomain, normalizeEmail, normalizeUrl } from "@/lib/normalize";

/**
 * Optional free-text field. "" and whitespace become null, so a form can
 * clear a value by sending an empty string. Omitted keys stay undefined
 * (= "don't change" for PATCH).
 */
export const optionalText = (max: number) =>
  z.preprocess(emptyToNull, z.string().max(max, `Must be ${max} characters or fewer`).nullable().optional());

export const requiredText = (max: number, label: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.string({ error: `${label} is required` }).min(1, `${label} is required`).max(max, `Must be ${max} characters or fewer`),
  );

export const optionalEmail = z.preprocess(
  (v) => {
    const value = emptyToNull(v);
    return typeof value === "string" ? normalizeEmail(value) : value;
  },
  z.email("Enter a valid email address").max(320).nullable().optional(),
);

export const optionalUrl = z.preprocess(
  (v) => {
    const value = emptyToNull(v);
    return typeof value === "string" ? normalizeUrl(value) : value;
  },
  z
    .url({ protocol: /^https?$/, error: "Enter a valid URL" })
    .max(2048)
    .nullable()
    .optional(),
);

/** Domain normalized to "acme.com"; invalid input is an error, not silently dropped. */
export const optionalDomain = z.preprocess(
  (v) => {
    const value = emptyToNull(v);
    if (typeof value !== "string") return value;
    return normalizeDomain(value) ?? { invalid: value };
  },
  z
    .string({ error: "Enter a valid domain, e.g. acme.com" })
    .max(253)
    .nullable()
    .optional(),
);

export const optionalUuid = z.preprocess(emptyToNull, z.uuid("Invalid id").nullable().optional());

export const uuidParam = z.uuid();

/** Positive integer from a query-string value, with fallback. */
export const intParam = (fallback: number, max = Number.MAX_SAFE_INTEGER) =>
  z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? fallback : Number(v)),
    z.number().int().min(1).max(max).catch(fallback),
  );

/** Enum from a query string; unknown values fall back instead of erroring (URLs are user-editable). */
export const enumParam = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.preprocess((v) => (v === "" ? undefined : v), z.enum(values).catch(fallback).default(fallback));

/** Flatten Zod issues into { field: message } for forms and API responses. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    out[key] ??= issue.message;
  }
  return out;
}
