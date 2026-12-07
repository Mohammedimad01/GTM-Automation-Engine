/**
 * In-memory stand-in for the HubSpot CRM API (2026-09 paths and response shapes
 * from HubSpot's API reference). Used by tests and `npm run hubspot:fake`, so
 * automated runs never touch a real CRM.
 */

type Contact = { id: string; properties: Record<string, string>; createdAt: string; updatedAt: string };
type Injected = { status: number; body?: unknown; headers?: Record<string, string> } | "network";

export type FakeHubSpotOptions = {
  /** The only token accepted (default "test-token"). */
  token?: string;
  /** Simulate a private app without contact scopes. */
  missingScopes?: boolean;
  /** HubSpot properties that don't exist in this fake portal (→ 400 PROPERTY_DOESNT_EXIST). */
  unknownProperties?: string[];
  portalId?: number;
  uiDomain?: string;
};

export function createFakeHubSpot(options: FakeHubSpotOptions = {}) {
  const token = options.token ?? "test-token";
  const state = {
    contacts: new Map<string, Contact>(),
    requests: [] as { method: string; path: string; authorized: boolean }[],
    /** Responses to return (in order) before normal handling: e.g. [{ status: 429 }, "network"]. */
    inject: [] as Injected[],
    nextId: 1001,
  };
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const error = (status: number, category: string, message: string, extra: Record<string, unknown> = {}) =>
    json({ status: "error", message, correlationId: `corr-${state.requests.length}`, category, ...extra }, status);
  const byEmail = (email: string) => [...state.contacts.values()].find((c) => c.properties.email?.toLowerCase() === email.toLowerCase());

  function validate(properties: Record<string, string>): Response | null {
    const unknown = Object.keys(properties).filter((p) => options.unknownProperties?.includes(p));
    if (unknown.length) {
      return error(400, "VALIDATION_ERROR", "Property values were not valid", {
        errors: unknown.map((p) => ({ message: `Property "${p}" does not exist`, code: "PROPERTY_DOESNT_EXIST", context: { propertyName: [p] } })),
      });
    }
    if (properties.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(properties.email)) {
      return error(400, "VALIDATION_ERROR", "Property values were not valid", {
        errors: [{ message: `Email address ${properties.email} is invalid`, code: "INVALID_EMAIL", context: { propertyName: ["email"] } }],
      });
    }
    return null;
  }

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init?.method ?? "GET";
    const authorized = new Headers(init?.headers).get("authorization") === `Bearer ${token}`;
    state.requests.push({ method, path, authorized });

    const injected = state.inject.shift();
    if (injected === "network") throw new TypeError("fetch failed (simulated network error)");
    if (injected)
      return json(injected.body ?? { status: "error", message: `Simulated HTTP ${injected.status}`, category: "ERROR" }, injected.status, injected.headers);

    if (!authorized) return error(401, "INVALID_AUTHENTICATION", "Authentication credentials not found.");

    if (path === "/account-info/2026-09/details" && method === "GET") {
      return json({
        portalId: options.portalId ?? 9990001,
        uiDomain: options.uiDomain ?? "app.hubspot.com",
        accountType: "STANDARD",
        timeZone: "US/Eastern",
        dataHostingLocation: "na1",
        companyCurrency: "USD",
        additionalCurrencies: [],
        utcOffset: "-05:00",
        utcOffsetMilliseconds: -18000000,
      });
    }

    if (path.startsWith("/crm/objects/2026-09/contacts") && options.missingScopes) {
      return error(403, "MISSING_SCOPES", "This app hasn't been granted all required scopes to make this call.", {
        errors: [{ message: "One or more of the following scopes are required.", context: { requiredGranularScopes: ["crm.objects.contacts.read"] } }],
      });
    }

    if (path === "/crm/objects/2026-09/contacts" && method === "GET") {
      return json({ results: [...state.contacts.values()].slice(0, 1).map((c) => ({ id: c.id, properties: { email: c.properties.email } })) });
    }

    if (path === "/crm/objects/2026-09/contacts/batch/upsert" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as { inputs: { id: string; idProperty: string; properties: Record<string, string> }[] };
      const now = new Date().toISOString();
      const results = [];
      for (const input of body.inputs) {
        const invalid = validate({ ...input.properties, email: input.id });
        if (invalid) return invalid;
        const existing = byEmail(input.id);
        if (existing) {
          Object.assign(existing.properties, input.properties, { email: existing.properties.email });
          existing.updatedAt = now;
          results.push({ id: existing.id, new: false, properties: existing.properties, createdAt: existing.createdAt, updatedAt: now, archived: false });
        } else {
          const id = String(state.nextId++);
          const contact = { id, properties: { ...input.properties, email: input.id }, createdAt: now, updatedAt: now };
          state.contacts.set(id, contact);
          results.push({ id, new: true, properties: contact.properties, createdAt: now, updatedAt: now, archived: false });
        }
      }
      return json({ status: "COMPLETE", results, startedAt: now, completedAt: now });
    }

    const one = /^\/crm\/objects\/2026-09\/contacts\/([^/]+)$/.exec(path);
    if (one && method === "PATCH") {
      const contact = state.contacts.get(decodeURIComponent(one[1]));
      if (!contact) return error(404, "OBJECT_NOT_FOUND", "resource not found");
      const { properties } = JSON.parse(String(init?.body)) as { properties: Record<string, string> };
      const invalid = validate(properties);
      if (invalid) return invalid;
      const other = properties.email && byEmail(properties.email);
      if (other && other.id !== contact.id) return error(409, "CONFLICT", `Contact already exists. Existing ID: ${other.id}`);
      Object.assign(contact.properties, properties);
      contact.updatedAt = new Date().toISOString();
      return json({ id: contact.id, properties: contact.properties, createdAt: contact.createdAt, updatedAt: contact.updatedAt, archived: false });
    }

    return error(404, "OBJECT_NOT_FOUND", `No route for ${method} ${path}`);
  };

  return { fetchImpl, state, token };
}
