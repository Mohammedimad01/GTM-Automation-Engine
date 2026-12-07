// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { countryName, mapClayCompany, mapClayPerson, missingCompanyData, planEnrichment, planLeadEnrichment } from "@/lib/clay";
import { createFakeClay, fakeEnrichCompanyResult, fakeEnrichPersonResult } from "@/test/fake-clay";

import { ClayClient, ClayError } from "./client";

const noSleep = async () => {};
const client = (fetchImpl: typeof fetch) => new ClayClient({ apiKey: "test-key", fetchImpl, sleep: noSleep, minIntervalMs: 0 });
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

describe("mapClayCompany (structure observed in live Clay responses)", () => {
  it("maps firmographics to company fields and keeps extra signals as facts", () => {
    const m = mapClayCompany({ "Enrich Company": fakeEnrichCompanyResult("acme.example") });
    expect(m.fields).toEqual({
      domain: "acme.example",
      website: "https://acme.example",
      linkedinUrl: "https://www.linkedin.com/company/acme",
      industry: "Software Development",
      employeeCount: 320,
      city: "Berlin",
      country: "Germany", // ISO "DE" → name, so ICP locations like "Germany" match
      description: "acme builds B2B workflow software (sample data).",
    });
    expect(m.facts).toMatchObject({ sizeRange: "201-500 employees", annualRevenueRange: "10M-50M", fundingRange: "$10M - $50M", founded: 2015, businessType: ["B2B"], tags: ["B2B", "SaaS"] });
  });

  it("validates values instead of trusting them", () => {
    const m = mapClayCompany(fakeEnrichCompanyResult("x.example", { domain: "not a domain", employee_count: "lots", url: "https://evil.example/x", structured_locations: [] }));
    expect(m.fields.domain).toBeUndefined();
    expect(m.fields.employeeCount).toBeUndefined();
    expect(m.fields.linkedinUrl).toBeUndefined();
    expect(m.fields.city).toBe("Berlin"); // falls back to locality
    expect(m.warnings.length).toBe(2);
  });

  it("handles empty results", () => {
    expect(mapClayCompany(null)).toMatchObject({ fields: {}, facts: { businessType: [], tags: [] } });
    expect(countryName("AU")).toBe("Australia");
    expect(countryName("Germany")).toBe("Germany");
  });
});

describe("planEnrichment", () => {
  const mapped = { industry: "Software", employeeCount: 300, country: "Germany", city: "Berlin" };
  it("fills only empty fields by default and keeps existing (manual) values", () => {
    const plan = planEnrichment({ industry: "Fintech", employeeCount: null, country: "", city: "Berlin" }, mapped);
    expect(plan).toEqual({ changes: { employeeCount: 300, country: "Germany" }, filled: ["employeeCount", "country"], kept: ["industry"], overwritten: [] });
  });
  it("replaces existing values only when overwrite is requested", () => {
    const plan = planEnrichment({ industry: "Fintech", employeeCount: 10 }, mapped, true);
    expect(plan.overwritten).toEqual(["industry", "employeeCount"]);
    expect(plan.changes).toMatchObject({ industry: "Software", employeeCount: 300 });
  });
});

describe("missingCompanyData", () => {
  const empty = { industry: null, employeeCount: null, country: null, city: null, description: null };
  it("without an ICP, all key fields count", () => expect(missingCompanyData(empty)).toEqual(["industry", "employee count", "location", "description"]));
  it("with an ICP, only fields the ICP uses trigger enrichment", () => {
    const icp = { targetIndustries: ["Software"], excludedIndustries: [], minEmployees: null, maxEmployees: null, targetLocations: [], excludedLocations: [], businessCharacteristics: [] };
    expect(missingCompanyData(empty, icp)).toEqual(["industry"]);
    expect(missingCompanyData({ ...empty, industry: "Software" }, icp)).toEqual([]);
  });
});

describe("ClayClient", () => {
  it("sends the key in the clay-api-key header and runs the async flow", async () => {
    const fake = createFakeClay({ pollsUntilComplete: 2 });
    const c = client(fake.fetchImpl);
    const runId = await c.startRun("function:t_x", [{ id: "a", inputs: { "Company Identifier": "acme.example" } }]);
    const results = await c.waitForResults(runId, { intervalMs: 0 });
    expect(results).toMatchObject({ status: "complete", total: 1, data: [{ id: "a", status: "complete" }] });
    expect(fake.state.requests.every((r) => r.apiKey === "test-key")).toBe(true);
    expect((await c.creditBalance()).balance).toBe(999.5);
  });

  it("never retries a run start on 5xx or network errors (credits could be spent twice)", async () => {
    const f500 = vi.fn<typeof fetch>(async () => json({ message: "boom" }, 500));
    await expect(client(f500).startRun("function:t_x", [{ id: "a", inputs: {} }])).rejects.toMatchObject({ kind: "unavailable" });
    expect(f500).toHaveBeenCalledTimes(1);
    const fNet = vi.fn<typeof fetch>(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(client(fNet).startRun("function:t_x", [{ id: "a", inputs: {} }])).rejects.toBeInstanceOf(ClayError);
    expect(fNet).toHaveBeenCalledTimes(1);
  });

  it("retries a run start on 429 (Clay ran nothing), honoring Retry-After", async () => {
    const sleeps: number[] = [];
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ message: "Too many requests" }, 429, { "retry-after": "3" }))
      .mockResolvedValueOnce(json({ routine_run_id: "run_1", status: "in_progress" }, 202));
    const c = new ClayClient({ apiKey: "k", fetchImpl: f, sleep: async (ms) => void sleeps.push(ms), minIntervalMs: 0 });
    expect(await c.startRun("function:t_x", [{ id: "a", inputs: {} }])).toBe("run_1");
    expect(sleeps).toContain(3000);
  });

  it("retries reads on 5xx and maps auth/validation errors without retrying", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json({ balance: 10, action_execution_balance: 5 }));
    expect((await client(f).creditBalance()).balance).toBe(10);
    const auth = vi.fn<typeof fetch>(async () => json({ message: "Authentication required" }, 401));
    await expect(client(auth).me()).rejects.toMatchObject({ kind: "auth" });
    expect(auth).toHaveBeenCalledTimes(1);
  });

  it("collects every page of a completed run", async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ routine_run_id: "r", status: "complete", total: 2, finished: 2, data: [{ id: "1", status: "complete", result: {} }], cursor: "c1" }))
      .mockResolvedValueOnce(json({ routine_run_id: "r", status: "complete", total: 2, finished: 2, data: [{ id: "2", status: "failed", error: { message: "x" } }] }));
    const r = await client(f).getResults("r");
    expect(r.data.map((d) => d.id)).toEqual(["1", "2"]);
    expect(String(f.mock.calls[1][0])).toContain("cursor=c1");
  });
});

describe("mapClayPerson (defensive: live shape not yet observed)", () => {
  it("maps professional fields and never returns contact details", () => {
    const m = mapClayPerson({ "Enrich Person": fakeEnrichPersonResult() });
    expect(m.fields).toEqual({ jobTitle: "VP of Revenue Operations", linkedinUrl: "https://www.linkedin.com/in/sam-sample", city: "Munich", country: "Germany" });
    expect(JSON.stringify(m)).not.toMatch(/private\.example|\+49/);
    expect(m.facts.currentCompany).toBe("Acme");
  });

  it("falls back to the current experience title and ISO country; rejects non-person URLs", () => {
    const m = mapClayPerson({ latest_experience: { title: "CTO", is_current: true }, country: "fr", url: "https://www.linkedin.com/company/x" });
    expect(m.fields).toEqual({ jobTitle: "CTO", country: "France" });
    expect(m.warnings).toHaveLength(1);
  });

  it("plans fill-empty-only updates", () => {
    const plan = planLeadEnrichment({ jobTitle: "Head of Sales", city: null, country: "", linkedinUrl: null }, { jobTitle: "VP Sales", city: "Munich", country: "Germany" });
    expect(plan.changes).toEqual({ city: "Munich", country: "Germany" });
    expect(plan.kept).toEqual(["jobTitle"]);
  });
});
