/**
 * In-memory stand-in for the Clay Public API (shapes copied from live
 * responses on 2026-12-07; values are FAKE sample data on .example domains).
 * Used by unit/integration tests and the local end-to-end check, so no
 * Clay credits are spent.
 */

export type FakeCompany = Record<string, unknown>;

/** Synthetic Enrich Company payload with the same structure Clay returned for real companies. */
export function fakeEnrichCompanyResult(identifier: string, overrides: FakeCompany = {}): FakeCompany {
  const domain = identifier.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "").replace(/^linkedin\.com.*/, "sample.example");
  const slug = domain.split(".")[0];
  return {
    url: `https://www.linkedin.com/company/${slug}`,
    name: slug.charAt(0).toUpperCase() + slug.slice(1),
    size: "201-500 employees",
    slug,
    type: "Privately Held",
    domain,
    org_id: 1,
    country: "DE",
    founded: 2015,
    website: `https://${domain}`,
    industry: "Software Development",
    locality: "Berlin, Berlin",
    logo_url: "https://example.invalid/logo.png",
    locations: [],
    company_id: 1,
    description: `${slug} builds B2B workflow software (sample data).`,
    specialties: [],
    last_refresh: "2026-12-01T00:00:00+00:00",
    annual_revenue: "10M-50M",
    employee_count: 320,
    follower_count: 1000,
    clay_company_id: 1,
    structured_locations: [{ city: "Berlin", state: "Berlin", region: "EMEA", country_iso: "DE", postal_code: "10115", is_headquarters: true }],
    structured_locations_count: 1,
    total_funding_amount_range_usd: "$10M - $50M",
    derived_datapoints: { business_type: ["B2B"], pattern_tags: "B2B, SaaS", business_stage: "Growth", revenue_streams: ["Subscriptions/Recurring"] },
    ...overrides,
  };
}

/**
 * Synthetic Enrich Person payload. NOTE: the real shape has not been observed yet
 * (no live person run); this mirrors common Clay person fields and includes
 * contact details so tests can prove they are never stored.
 */
export function fakeEnrichPersonResult(overrides: FakeCompany = {}): FakeCompany {
  return {
    name: "Sam Sample",
    title: "VP of Revenue Operations",
    headline: "RevOps leader (sample data)",
    url: "https://www.linkedin.com/in/sam-sample",
    location_name: "Munich, Bavaria, Germany",
    email: "sam@private.example",
    phone_number: "+49 000 000",
    latest_experience: { title: "VP of Revenue Operations", company: "Acme", is_current: true },
    ...overrides,
  };
}

const PERSON_KEYS = ["Professional Profile URL", "Email"];

type Options = {
  /** Per-identifier result override, or "fail" to make that item fail. */
  responses?: Record<string, FakeCompany | "fail">;
  /** How many results polls return 202 before completing. */
  pollsUntilComplete?: number;
  /** Force POST /run to respond with this status. */
  runStatus?: number;
  creditsPerItem?: number;
  /** Per-email/LinkedIn person result override, or "fail". */
  personResponses?: Record<string, FakeCompany | "fail">;
};

export function createFakeClay(options: Options = {}) {
  const state = { balance: 1000, runs: new Map<string, { routineId: string; items: { id: string; inputs: Record<string, unknown> }[]; polls: number }>(), runRequests: 0, requests: [] as { method: string; path: string; apiKey: string | null }[] };
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/public\/v0/, "");
    const method = init?.method ?? "GET";
    const apiKey = new Headers(init?.headers).get("clay-api-key");
    state.requests.push({ method, path, apiKey });
    if (!apiKey) return json({ message: "Authentication required" }, 401);

    if (path === "/me") return json({ user: { id: "1" }, workspace: { id: "123" } });
    if (path === "/credits/balance") return json({ balance: state.balance, action_execution_balance: 5000 });

    const run = /^\/routines\/([^/]+)\/run$/.exec(path);
    if (run && method === "POST") {
      state.runRequests++;
      if (options.runStatus) return json({ message: "Simulated failure" }, options.runStatus);
      const body = JSON.parse(String(init?.body)) as { items: { id: string; inputs: Record<string, unknown> }[] };
      const missing = body.items.find((i) => !i.inputs["Company Identifier"] && !PERSON_KEYS.some((k) => i.inputs[k]));
      if (missing) return json({ message: `Invalid inputs for item ${missing.id}: Company Identifier: Missing required field: Company Identifier` }, 400);
      const id = `run_fake${state.runRequests}_${Math.random().toString(36).slice(2, 10)}`; // unique, like real Clay run ids
      state.runs.set(id, { routineId: decodeURIComponent(run[1]), items: body.items, polls: 0 });
      return json({ routine_run_id: id, status: "in_progress" }, 202);
    }

    const results = /^\/routines\/run\/([^/]+)\/results$/.exec(path);
    if (results) {
      const r = state.runs.get(decodeURIComponent(results[1]));
      if (!r) return json({ message: "Not found" }, 404);
      r.polls++;
      if (r.polls <= (options.pollsUntilComplete ?? 1)) return json({ routine_run_id: results[1], status: "in_progress", total: r.items.length, finished: 0 }, 202);
      if (r.polls === (options.pollsUntilComplete ?? 1) + 1) state.balance -= (options.creditsPerItem ?? 0.5) * r.items.length;
      return json({
        routine_run_id: results[1],
        status: "complete",
        total: r.items.length,
        finished: r.items.length,
        data: r.items.map((item) => {
          if (!item.inputs["Company Identifier"]) {
            const key = String(item.inputs["Professional Profile URL"] ?? item.inputs["Email"]);
            const response = options.personResponses?.[key];
            if (response === "fail") return { id: item.id, status: "failed", error: { message: "No person found" } };
            return { id: item.id, status: "complete", result: { "Enrich Person": response ?? fakeEnrichPersonResult() } };
          }
          const identifier = String(item.inputs["Company Identifier"]);
          const response = options.responses?.[identifier];
          if (response === "fail") return { id: item.id, status: "failed", error: { message: "Provider request failed" } };
          return { id: item.id, status: "complete", result: { "Enrich Company": response ?? fakeEnrichCompanyResult(identifier) } };
        }),
      });
    }
    return json({ message: "Not found" }, 404);
  };

  return { fetchImpl, state };
}
