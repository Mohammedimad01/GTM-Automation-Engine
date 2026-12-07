// @vitest-environment node
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companies, leads } from "@/db/schema";
import { icpCreateSchema } from "@/lib/validation/icp";
import type { AiProvider, CompletionRequest } from "@/server/ai/types";
import { createIcpProfile } from "@/server/icp";
import { createLead } from "@/server/leads";
import { qualifyLead } from "@/server/qualification";
import { createTestWorkspaces } from "@/test/db-fixtures";
import { createFakeClay, fakeEnrichPersonResult } from "@/test/fake-clay";

import { ClayClient } from "./client";
import { listCompanyEnrichments } from "./enrichment";
import { enrichLeadNow, personEnrichmentSummary, refreshOpenPersonEnrichment } from "./person";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;
const clayWith = (fake: ReturnType<typeof createFakeClay>) => new ClayClient({ apiKey: "test-key", fetchImpl: fake.fetchImpl, sleep: async () => {}, minIntervalMs: 0 });

function scripted(): AiProvider & { requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  return {
    name: "openai",
    model: "scripted-test-model",
    requests,
    async complete(req) {
      requests.push(req);
      const output = {
        score: 70,
        summary: "Industry and size match.",
        criteria: [{ criterion: "Target industry", result: "match", evidence: "company.industry", basis: "verified" }],
        missingInformation: [],
        recommendedAction: "Generate outreach.",
      };
      return { text: JSON.stringify(output), model: "scripted-test-model", usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 } };
    },
  };
}
const aiInput = (ai: ReturnType<typeof scripted>) => JSON.parse(ai.requests[0].prompt.slice(ai.requests[0].prompt.indexOf("{")));

describe.skipIf(!enabled)("Clay enrichment before qualification + person enrichment (integration, fake Clay)", () => {
  let A: string;
  let cleanup: () => Promise<void>;
  const lead: Record<string, string> = {};

  beforeAll(async () => {
    const ws = await createTestWorkspaces(1);
    [A] = ws.ids;
    cleanup = ws.cleanup;
    const db = getDb();
    const rows = await db
      .insert(companies)
      .values([
        { workspaceId: A, name: "Sparse", domain: "sparse.example" },
        { workspaceId: A, name: "Complete", domain: "complete.example", industry: "Software", employeeCount: 300, country: "Germany", description: "B2B SaaS" },
        { workspaceId: A, name: "Failing", domain: "failing.example" },
        { workspaceId: A, name: "Anonymous" },
      ])
      .returning({ id: companies.id, name: companies.name });
    const c = Object.fromEntries(rows.map((r) => [r.name, r.id]));
    for (const name of Object.keys(c)) lead[name] = (await createLead(A, { firstName: name, jobTitle: "VP Sales", companyId: c[name] })).id;
    lead.person = (await createLead(A, { firstName: "Sam", email: "sam@person.example", jobTitle: "Head of Sales" })).id;
    lead.nobody = (await createLead(A, { firstName: "Nobody" })).id;
    await createIcpProfile(A, icpCreateSchema.parse({ name: "EU SaaS", targetIndustries: ["Software"], targetLocations: ["Germany"], minEmployees: 50, maxEmployees: 2000 }));
  });
  afterAll(async () => cleanup?.());

  it("enriches missing company data first, then gives the AI the filled fields plus Clay facts", async () => {
    const fake = createFakeClay();
    const ai = scripted();
    const out = await qualifyLead(A, lead.Sparse, { providers: [ai], enrich: true, clayClient: clayWith(fake), enrichPollIntervalMs: 10 });
    expect(out.enrichment).toMatchObject({ attempted: true, status: "succeeded", missing: ["industry", "employee count", "location"] });
    expect(fake.state.runRequests).toBe(1);
    const input = aiInput(ai);
    expect(input.company).toMatchObject({ industry: "Software Development", employeeCount: 320, country: "Germany", thirdPartyData: { source: "Clay", annualRevenueRange: "10M-50M" } });
    expect(out.result.promptVersion).toBe("qualification-v2");
    expect(out.result.reasoning).toBe("Industry and size match."); // no failure note when enrichment worked
    expect((await listCompanyEnrichments(A, input.company ? (await getDb().select().from(leads).where(eq(leads.id, lead.Sparse)))[0].companyId! : ""))[0].payload?.source).toBe("qualification");
  });

  it("does not spend credits again when Clay recently enriched the company", async () => {
    const fake = createFakeClay();
    await getDb().update(companies).set({ industry: null }).where(and(eq(companies.workspaceId, A), eq(companies.name, "Sparse")));
    const out = await qualifyLead(A, lead.Sparse, { providers: [scripted()], enrich: true, clayClient: clayWith(fake) });
    expect(out.enrichment).toMatchObject({ attempted: false, reason: expect.stringContaining("already enriched") });
    expect(fake.state.runRequests).toBe(0);
    expect(out.result.reasoning).toContain("Clay enrichment skipped");
  });

  it("skips enrichment when the ICP-relevant data is complete, or when the setting is off", async () => {
    const fake = createFakeClay();
    const complete = await qualifyLead(A, lead.Complete, { providers: [scripted()], enrich: true, clayClient: clayWith(fake) });
    expect(complete.enrichment).toMatchObject({ attempted: false, missing: [] });
    const off = await qualifyLead(A, lead.Failing, { providers: [scripted()], enrich: false, clayClient: clayWith(fake) });
    expect(off.enrichment).toBeNull();
    expect(fake.state.runRequests).toBe(0);
  });

  it("qualifies anyway when Clay fails, explaining the failure and the missing data", async () => {
    const fake = createFakeClay({ responses: { "failing.example": "fail" } });
    const ai = scripted();
    const out = await qualifyLead(A, lead.Failing, { providers: [ai], enrich: true, clayClient: clayWith(fake), enrichPollIntervalMs: 10 });
    expect(out.enrichment).toMatchObject({ attempted: true, status: "failed" });
    expect(out.result.reasoning).toMatch(/Clay enrichment failed .*missing: industry, employee count, location/);
    expect(out.result.missingInformation).toEqual(expect.arrayContaining(["Company industry", "Company employee count"]));
    expect(aiInput(ai).company.industry).toBeNull();
    expect((out.result.inputSnapshot as { guardrails: { enrichment: unknown } }).guardrails.enrichment).toMatchObject({ status: "failed" });

    // An unreachable Clay (POST rejected) also never blocks qualification.
    await getDb().execute(sql`delete from company_enrichments where company_id = (select company_id from leads where id = ${lead.Failing})`);
    const down = await qualifyLead(A, lead.Failing, { providers: [scripted()], enrich: true, clayClient: clayWith(createFakeClay({ runStatus: 503 })) });
    expect(down.enrichment).toMatchObject({ attempted: true, status: "failed", error: expect.any(String) });
  });

  it("explains why enrichment can't run for a company without an identifier", async () => {
    const out = await qualifyLead(A, lead.Anonymous, { providers: [scripted()], enrich: true, clayClient: clayWith(createFakeClay()) });
    expect(out.enrichment).toMatchObject({ attempted: false, reason: expect.stringContaining("no domain") });
  });

  it("person enrichment fills empty lead fields only and never stores contact details", async () => {
    const fake = createFakeClay();
    const out = await enrichLeadNow(A, lead.person, { client: clayWith(fake), pollIntervalMs: 10 });
    expect(out).toMatchObject({ status: "succeeded", fieldsUpdated: ["linkedinUrl", "city", "country"], kept: ["jobTitle"], creditsUsed: 0.5 });
    const [row] = await getDb().select().from(leads).where(eq(leads.id, lead.person));
    expect(row).toMatchObject({ jobTitle: "Head of Sales", city: "Munich", country: "Germany", email: "sam@person.example", phone: null });
    const acts = await getDb().select().from(activities).where(eq(activities.leadId, lead.person));
    expect(JSON.stringify(acts)).not.toMatch(/private\.example|\+49/);
    expect(acts.map((a) => (a.metadata as { clay?: string }).clay).filter(Boolean).sort()).toEqual(["person_enrichment_finished", "person_enrichment_started"]);
    expect(await personEnrichmentSummary(A)).toMatchObject({ runs: 1, succeeded: 1, credits: 0.5 });
  });

  it("person enrichment: one Clay run for concurrent requests; failures are recorded; no identifier is refused", async () => {
    const fake = createFakeClay({ pollsUntilComplete: 2, personResponses: { "https://www.linkedin.com/in/sam-sample": fakeEnrichPersonResult({ title: "CRO" }) } });
    const client = clayWith(fake);
    // timeoutMs 0: the run is still in flight when each request returns, so the claims overlap.
    const outs = await Promise.all([1, 2, 3].map(() => enrichLeadNow(A, lead.person, { client, timeoutMs: 0 })));
    expect(fake.state.runRequests).toBe(1);
    expect(outs.map((o) => o.status).sort()).toEqual(["in_progress", "skipped", "skipped"]);
    // Results that arrive later are applied when the lead page refreshes open runs.
    await refreshOpenPersonEnrichment(A, lead.person, client);
    await refreshOpenPersonEnrichment(A, lead.person, client);
    expect(await personEnrichmentSummary(A)).toMatchObject({ runs: 2, succeeded: 2 });
    expect((await getDb().select().from(leads).where(eq(leads.id, lead.person)))[0].jobTitle).toBe("Head of Sales"); // manual value kept

    const failing = createFakeClay({ personResponses: { "https://www.linkedin.com/in/sam-sample": "fail" } });
    expect(await enrichLeadNow(A, lead.person, { client: clayWith(failing), pollIntervalMs: 10 })).toMatchObject({ status: "failed" });
    await expect(enrichLeadNow(A, lead.nobody, { client: clayWith(createFakeClay()) })).rejects.toThrow(/LinkedIn profile URL or email/);
  });
});
