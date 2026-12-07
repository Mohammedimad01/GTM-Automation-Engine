// @vitest-environment node
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companies, leads, qualificationResults } from "@/db/schema";
import { icpCreateSchema } from "@/lib/validation/icp";
import type { AiProvider, CompletionRequest } from "@/server/ai/types";
import { MockProvider } from "@/server/ai/mock";
import { NotFoundError, ValidationError } from "@/server/errors";
import { createIcpProfile } from "@/server/icp";
import { createLead } from "@/server/leads";
import { listQualifications, qualifyLead } from "@/server/qualification";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;

/** Deterministic stand-in for OpenAI/Gemini: returns the given JSON and records what it was sent. */
function scripted(output: object): AiProvider & { requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  return {
    name: "openai",
    model: "scripted-test-model",
    requests,
    async complete(req) {
      requests.push(req);
      return { text: JSON.stringify(output), model: "scripted-test-model", usage: { inputTokens: 120, outputTokens: 80, totalTokens: 200 } };
    },
  };
}

const aiAnswer = (score: number, extra: object = {}) => ({
  score,
  summary: "Title and industry match the ICP; employee count is not on record so size could not be checked.",
  criteria: [
    { criterion: "Target industry", result: "match", evidence: 'company.industry is "Software"', basis: "verified" },
    { criterion: "Seniority", result: "match", evidence: "VP title implies senior leadership (inferred)", basis: "assumption" },
    { criterion: "Company size", result: "unknown", evidence: "employeeCount is null", basis: "missing" },
  ],
  missingInformation: ["Employee count"],
  recommendedAction: "Generate a personalized email and confirm team size on the first call.",
  ...extra,
});

describe.skipIf(!enabled)("AI qualification (integration, mocked AI)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;
  let softwareLeadId: string;
  let bareLeadId: string;
  let gamblingLeadId: string;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const db = getDb();
    const [sw] = await db
      .insert(companies)
      .values({ workspaceId: A, name: "Acme", industry: "Software", city: "Berlin", country: "Germany", description: "B2B SaaS for logistics" })
      .returning({ id: companies.id });
    const [gamb] = await db.insert(companies).values({ workspaceId: A, name: "BetCo", industry: "Online Gambling", employeeCount: 300 }).returning({ id: companies.id });
    softwareLeadId = (await createLead(A, { firstName: "Vera", lastName: "Price", email: "vera@acme.example", jobTitle: "VP Sales", companyId: sw.id })).id;
    bareLeadId = (await createLead(A, { email: "someone@unknown.example" })).id;
    gamblingLeadId = (await createLead(A, { firstName: "Gus", jobTitle: "VP Sales", companyId: gamb.id })).id;
  });
  afterAll(async () => cleanup?.());

  it("refuses to qualify without an active ICP", async () => {
    expect(await captureError(qualifyLead(A, softwareLeadId, { providers: [scripted(aiAnswer(70))] }))).toBeInstanceOf(ValidationError);
  });

  it("qualifies a lead: validated AI result saved, lead updated, activity logged, exact input stored", async () => {
    await createIcpProfile(
      A,
      icpCreateSchema.parse({
        name: "EU SaaS",
        targetIndustries: ["Software"],
        targetLocations: ["Germany"],
        minEmployees: 50,
        maxEmployees: 2000,
        targetJobTitles: ["VP Sales"],
        excludedIndustries: ["Gambling"],
      }),
    );
    const ai = scripted(aiAnswer(72));
    const outcome = await qualifyLead(A, softwareLeadId, { providers: [ai] });

    expect(outcome.result).toMatchObject({ score: 72, category: "medium_fit", provider: "openai", model: "scripted-test-model", promptVersion: "qualification-v1" });
    expect(outcome.result.matchedCriteria.map((c) => [c.criterion, c.basis])).toEqual([
      ["Target industry", "verified"],
      ["Seniority", "assumption"],
    ]);
    expect(outcome.result.unmatchedCriteria[0]).toMatchObject({ criterion: "Company size", result: "unknown", basis: "missing" });
    expect(outcome.result.missingInformation).toContain("Company employee count"); // detected in code
    expect(outcome.statusChange).toEqual({ from: "new", to: "qualified" });
    expect(outcome.ai.usage.totalTokens).toBe(200);

    // The exact input sent to the AI is stored, and the full email address was NOT sent.
    const snapshot = outcome.result.inputSnapshot as { input: { lead: Record<string, unknown>; company: Record<string, unknown> } };
    expect(snapshot.input.lead).toMatchObject({ name: "Vera Price", emailDomain: "acme.example", jobTitle: "VP Sales" });
    expect(JSON.stringify(ai.requests[0].prompt)).not.toContain("vera@acme.example");
    expect(ai.requests[0].prompt).toContain('"industry": "Software"');

    const [lead] = await getDb().select().from(leads).where(eq(leads.id, softwareLeadId));
    expect(lead).toMatchObject({ icpScore: 72, fitCategory: "medium_fit", status: "qualified" });
    expect(lead.qualifiedAt).not.toBeNull();
    const [act] = await getDb().select().from(activities).where(and(eq(activities.leadId, softwareLeadId), eq(activities.type, "lead_qualified")));
    expect(act.metadata).toMatchObject({ score: 72, provider: "openai", usage: { totalTokens: 200 } });
  });

  it("keeps history: re-qualifying appends a new result and never overwrites the old one", async () => {
    await qualifyLead(A, softwareLeadId, { providers: [scripted(aiAnswer(85))] });
    const history = await listQualifications(A, softwareLeadId);
    expect(history.map((h) => [h.score, h.category])).toEqual([
      [85, "high_fit"],
      [72, "medium_fit"],
    ]);
    // Later funnel stages aren't overwritten by re-qualification.
    expect((await getDb().select().from(leads).where(eq(leads.id, softwareLeadId)))[0]).toMatchObject({ icpScore: 85, status: "qualified" });
  });

  it("reports missing information for a lead with almost no data (and doesn't treat gaps as matches)", async () => {
    const outcome = await qualifyLead(A, bareLeadId, { providers: [new MockProvider()] });
    expect(outcome.result.missingInformation).toEqual(expect.arrayContaining(["Associated company", "Company industry", "Job title", "Location"]));
    expect(outcome.result.score).toBeLessThan(60);
    expect(outcome.result.provider).toBe("mock");
  });

  it("applies exclusion rules in code: score capped even if the AI scores high", async () => {
    const outcome = await qualifyLead(A, gamblingLeadId, { providers: [scripted(aiAnswer(95))] });
    expect(outcome.result).toMatchObject({ score: 20, category: "not_a_fit" });
    expect(outcome.result.reasoning).toContain("capped at 20");
    expect(outcome.result.unmatchedCriteria.some((c) => c.criterion === "Exclusion rule")).toBe(true);
    expect((outcome.result.inputSnapshot as { guardrails: { aiScore: number } }).guardrails.aiScore).toBe(95);
    expect(outcome.statusChange).toEqual({ from: "new", to: "disqualified" });
  });

  it("never saves an invalid AI response", async () => {
    const before = (await getDb().select().from(qualificationResults).where(eq(qualificationResults.leadId, bareLeadId))).length;
    const bad = scripted({ score: 150, summary: "x", criteria: [], missingInformation: [], recommendedAction: "" });
    const error = await captureError(qualifyLead(A, bareLeadId, { providers: [bad] }));
    expect(error).toMatchObject({ kind: "invalid_output" });
    expect(bad.requests).toHaveLength(2); // one repair attempt
    expect((await getDb().select().from(qualificationResults).where(eq(qualificationResults.leadId, bareLeadId))).length).toBe(before);
  });

  it("isolates workspaces", async () => {
    expect(await captureError(qualifyLead(B, softwareLeadId, { providers: [scripted(aiAnswer(70))] }))).toBeInstanceOf(NotFoundError);
    expect(await listQualifications(B, softwareLeadId)).toEqual([]);
  });
});
