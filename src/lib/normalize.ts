/**
 * Input normalizers shared by forms, API validation and CSV import, so the
 * same value is always stored the same way (and duplicates are detectable).
 */

/** Trim; empty/whitespace-only strings become null. */
export function emptyToNull(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Add https:// when the scheme is missing, e.g. "acme.com" → "https://acme.com". */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Bare, lowercase domain from a domain, URL or email-ish input:
 * "https://www.Acme.com/about" → "acme.com". Returns null if not a valid hostname.
 */
export function normalizeDomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // scheme
  value = value.replace(/^[^@/]*@/, ""); // user@ (mailto-like)
  value = value.split(/[/?#]/)[0]; // path, query, fragment
  value = value.replace(/:\d+$/, ""); // port
  value = value.replace(/^www\d*\./, "").replace(/\.$/, "");
  return HOSTNAME.test(value) ? value : null;
}

/** Parse "1,200" / "1200" / " 1 200 " → 1200. Ranges like "51-200" are NOT guessed: returns null. */
export function parseEmployeeCount(input: string): number | null {
  const compact = input.trim().replace(/[,\s_]/g, "");
  if (!/^\d+$/.test(compact)) return null;
  const n = Number(compact);
  return Number.isSafeInteger(n) ? n : null;
}

/** Escape LIKE/ILIKE wildcards so user search text is matched literally. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function fullName(first: string | null | undefined, last: string | null | undefined): string {
  return [first, last].filter(Boolean).join(" ").trim();
}
