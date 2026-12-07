import "server-only";

import { HUBSPOT_API_VERSION } from "@/lib/hubspot";
import { getServerEnv } from "@/lib/env";
import { redactSecrets } from "@/lib/redact";

/**
 * HubSpot CRM API client for a private app access token (server-side only).
 *
 * Retries: every operation used here is idempotent (GET, PATCH by record id,
 * batch upsert keyed by email), so retrying cannot create a duplicate contact.
 * We retry on 429 (except the DAILY limit), 5xx, network errors and timeouts,
 * with backoff. 4xx validation/auth/conflict errors are never retried.
 */

export const HUBSPOT_DEFAULT_BASE_URL = "https://api.hubapi.com";

export type HubSpotErrorKind =
  | "not_configured"
  | "auth"
  | "missing_scopes"
  | "rate_limit"
  | "validation"
  | "conflict"
  | "not_found"
  | "unavailable"
  | "timeout"
  | "network";

export type HubSpotErrorDetails = {
  category?: string;
  correlationId?: string;
  /** For a 409 "Contact already exists. Existing ID: 123". */
  existingId?: string;
  missingScopes?: string[];
  /** Property names HubSpot rejected. */
  properties?: string[];
  policyName?: string;
};

export class HubSpotError extends Error {
  constructor(
    readonly kind: HubSpotErrorKind,
    message: string,
    readonly status?: number,
    readonly details: HubSpotErrorDetails = {},
  ) {
    super(message);
    this.name = "HubSpotError";
  }
  /** Worth retrying later (the operation itself was valid). */
  get retryable() {
    return ["rate_limit", "unavailable", "timeout", "network"].includes(this.kind);
  }
}

export type HubSpotAccount = { portalId: number; uiDomain: string; accountType: string; timeZone: string | null; dataHostingLocation: string | null };
export type UpsertResult = { id: string; created: boolean };

type ClientOptions = {
  token: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  maxAttempts?: number;
};

type HubSpotErrorBody = {
  message?: string;
  category?: string;
  subCategory?: string;
  correlationId?: string;
  policyName?: string;
  errorType?: string;
  context?: Record<string, unknown>;
  errors?: { message?: string; code?: string; context?: Record<string, unknown> }[];
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const v = HUBSPOT_API_VERSION;

const asStringList = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** Turn a HubSpot error response into a typed, user-readable error (never includes the token). */
export function toHubSpotError(status: number, body: HubSpotErrorBody | null): HubSpotError {
  const msg = redactSecrets(body?.message ?? `HubSpot returned HTTP ${status}`).slice(0, 500);
  const base: HubSpotErrorDetails = { category: body?.category ?? body?.errorType, correlationId: body?.correlationId };
  if (status === 401) return new HubSpotError("auth", "HubSpot rejected the access token (invalid, expired or revoked).", status, base);
  if (status === 403) {
    const scopes = [
      ...asStringList(body?.context?.requiredGranularScopes),
      ...asStringList(body?.context?.requiredScopes),
      ...(body?.errors ?? []).flatMap((e) => [...asStringList(e.context?.requiredGranularScopes), ...asStringList(e.context?.requiredScopes)]),
    ];
    if (body?.category === "MISSING_SCOPES" || scopes.length) {
      return new HubSpotError(
        "missing_scopes",
        `The HubSpot private app is missing permissions${scopes.length ? `: ${[...new Set(scopes)].join(", ")}` : ""}.`,
        status,
        { ...base, missingScopes: [...new Set(scopes)] },
      );
    }
    return new HubSpotError("auth", `HubSpot refused access: ${msg}`, status, base);
  }
  if (status === 404) return new HubSpotError("not_found", msg, status, base);
  if (status === 409) {
    const existingId = /Existing ID:\s*(\d+)/i.exec(body?.message ?? "")?.[1];
    return new HubSpotError("conflict", existingId ? `A HubSpot contact with this email already exists (ID ${existingId}).` : msg, status, {
      ...base,
      existingId,
    });
  }
  if (status === 429) {
    const daily = body?.policyName === "DAILY";
    return new HubSpotError(
      "rate_limit",
      daily ? "HubSpot's daily API limit was reached. Try again tomorrow." : "HubSpot is rate-limiting requests. Try again shortly.",
      status,
      {
        ...base,
        policyName: body?.policyName,
      },
    );
  }
  if (status >= 500) return new HubSpotError("unavailable", `HubSpot is unavailable (HTTP ${status}). Try again shortly.`, status, base);
  // 400 / other 4xx: validation (invalid email, unknown property, bad value…)
  const properties = [
    ...new Set(
      (body?.errors ?? [])
        .map((e) => e.context?.propertyName)
        .flat()
        .filter((p): p is string => typeof p === "string"),
    ),
  ];
  const detail = (body?.errors ?? [])
    .map((e) => e.message)
    .filter(Boolean)
    .slice(0, 3)
    .join("; ");
  return new HubSpotError("validation", redactSecrets(`HubSpot rejected the data: ${detail || msg}`).slice(0, 500), status, { ...base, properties });
}

export class HubSpotClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;

  constructor(private readonly opts: ClientOptions) {
    this.baseUrl = (opts.baseUrl ?? HUBSPOT_DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? defaultSleep;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.maxAttempts = opts.maxAttempts ?? 4;
  }

  private async request<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<{ status: number; data: T }> {
    let lastError: HubSpotError | null = null;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method,
          headers: { authorization: `Bearer ${this.opts.token}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        lastError = timedOut
          ? new HubSpotError("timeout", "HubSpot did not respond in time.")
          : new HubSpotError("network", `Could not reach HubSpot: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
        if (attempt < this.maxAttempts) await this.sleep(this.backoff(attempt));
        continue;
      }

      const text = await response.text();
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (response.ok) return { status: response.status, data: data as T };

      lastError = toHubSpotError(response.status, data as HubSpotErrorBody | null);
      const retry = lastError.retryable && lastError.details.policyName !== "DAILY" && attempt < this.maxAttempts;
      if (!retry) throw lastError;
      const retryAfter = Number(response.headers.get("retry-after"));
      // The burst window is 10 s; wait for the header if given, else back off.
      await this.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 10_000) : this.backoff(attempt));
    }
    throw lastError ?? new HubSpotError("unavailable", "HubSpot request failed");
  }

  private backoff(attempt: number) {
    return Math.min(500 * 2 ** (attempt - 1), 8_000);
  }

  /** Validates the token and returns the portal it belongs to. */
  async accountDetails(): Promise<HubSpotAccount> {
    const { data } = await this.request<Partial<HubSpotAccount>>("GET", `/account-info/${v}/details`);
    if (typeof data?.portalId !== "number" || typeof data.uiDomain !== "string")
      throw new HubSpotError("unavailable", "HubSpot returned unexpected account details");
    return {
      portalId: data.portalId,
      uiDomain: data.uiDomain,
      accountType: String(data.accountType ?? "unknown"),
      timeZone: data.timeZone ?? null,
      dataHostingLocation: data.dataHostingLocation ?? null,
    };
  }

  /** Read check: proves the token has crm.objects.contacts.read (write is proven by the first sync). */
  async checkContactsAccess(): Promise<void> {
    await this.request("GET", `/crm/objects/${v}/contacts?limit=1&properties=email`);
  }

  /** Create-or-update keyed by email (HubSpot matches existing contacts, so retries never duplicate). */
  async upsertContactByEmail(email: string, properties: Record<string, string>): Promise<UpsertResult> {
    type R = {
      status?: string;
      results?: { id: string; new?: boolean }[];
      errors?: { message?: string; category?: string; context?: Record<string, unknown> }[];
      numErrors?: number;
    };
    const { status, data } = await this.request<R>("POST", `/crm/objects/${v}/contacts/batch/upsert`, {
      inputs: [{ id: email, idProperty: "email", properties }],
    });
    // 207 multi-status: the batch call succeeded but our single input failed.
    if (status === 207 || (data?.errors?.length && !data.results?.length)) {
      const first = data?.errors?.[0];
      throw toHubSpotError(400, { message: first?.message, category: first?.category, errors: data?.errors });
    }
    const result = data?.results?.[0];
    if (!result?.id) throw new HubSpotError("unavailable", "HubSpot did not return a contact id");
    return { id: String(result.id), created: result.new === true };
  }

  /** Update an existing contact by its HubSpot record id. */
  async updateContact(contactId: string, properties: Record<string, string>): Promise<{ id: string }> {
    const { data } = await this.request<{ id: string }>("PATCH", `/crm/objects/${v}/contacts/${encodeURIComponent(contactId)}`, { properties });
    return { id: String(data?.id ?? contactId) };
  }
}

/** Client from server env; throws a clear error when the token isn't set. */
export function createHubSpotClient(): HubSpotClient {
  const env = getServerEnv();
  if (!env.HUBSPOT_ACCESS_TOKEN) throw new HubSpotError("not_configured", "HubSpot is not configured (HUBSPOT_ACCESS_TOKEN is not set)");
  return new HubSpotClient({ token: env.HUBSPOT_ACCESS_TOKEN, baseUrl: env.HUBSPOT_API_BASE_URL });
}
