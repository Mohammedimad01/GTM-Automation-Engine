// @vitest-environment node
// Deterministic AI and a fake n8n endpoint: set before any module reads the env.
process.env.AI_PROVIDER = "mock";
process.env.N8N_WEBHOOK_BASE_URL = "https://n8n.example.test/webhook";
process.env.N8N_WEBHOOK_SECRET = "test-secret-0123456789abcdef0123456789abcdef";
process.env.APP_BASE_URL = "https://app.example.test";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getDb } from "@/db";
import { activities, companies, outreachDrafts, qualificationResults, workflowExecutions } from "@/db/schema";
import { icpCreateSchema } from "@/lib/validation/icp";
import { outreachGenerateSchema } from "@/lib/outreach";
import { ConflictError, ValidationError } from "@/server/errors";
import { createIcpProfile } from "@/server/icp";
import { createLead } from "@/server/leads";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";

import { authenticateRun, claimRun, completeRun, createRun, expireStaleRuns, getRun, getRunContext, listRuns, runOutreachStep, runQualifyStep, triggerWorkflow } from "./runs";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;
const withToken = (token: string | null) => new Request("https://app.example.test/x", { headers: token ? { Authorization: `Bearer ${token}` } : {} });
const email = outreachGenerateSchema.parse({ channel: "email", offering: "faster lead routing" });

describe.skipIf(!enabled)("n8n automation runs (integration, mock AI)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;
  let leadA: string;
  let leadB: string;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const [co] = await getDb().insert(companies).values({ workspaceId: A, name: "Acme", industry: "Software", employeeCount: 300, country: "Germany" }).returning({ id: companies.id });
    leadA = (await createLead(A, { firstName: "Ada", jobTitle: "VP Sales", companyId: co.id })).id;
    leadB = (await createLead(B, { firstName: "Bea" })).id;
    await createIcpProfile(A, icpCreateSchema.parse({ name: "SaaS", targetIndustries: ["Software"], targetJobTitles: ["VP Sales"], targetLocations: ["Germany"] }));
  });
  afterAll(async () => cleanup?.());

  describe("idempotency", () => {
    it("same idempotency key → same run; token issued only once", async () => {
      const first = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "evt-1", trigger: "n8n", issueToken: true });
      const again = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "evt-1", trigger: "n8n", issueToken: true });
      expect(first).toMatchObject({ replay: false, run: { status: "running" } });
      expect(first.token).toMatch(/^run_/);
      expect(again).toMatchObject({ replay: true, token: null, run: { id: first.run.id } });
    });

    it("concurrent duplicates create exactly one run", async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () => createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "evt-burst", trigger: "n8n", issueToken: true })),
      );
      expect(results.filter((r) => !r.replay)).toHaveLength(1);
      expect(new Set(results.map((r) => r.run.id)).size).toBe(1);
    });

    it("rejects a lead from another workspace", async () => {
      expect(await captureError(createRun(A, { workflowKey: "lead_qualification", leadId: leadB, idempotencyKey: "x", trigger: "n8n", issueToken: true }))).toBeInstanceOf(
        ValidationError,
      );
    });
  });

  describe("authentication", () => {
    it("accepts only the run's own unexpired token", async () => {
      const { run, token } = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "auth-1", trigger: "n8n", issueToken: true });
      const other = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "auth-2", trigger: "n8n", issueToken: true });
      await expect(authenticateRun(withToken(token), run.id)).resolves.toMatchObject({ id: run.id, workspaceId: A });
      await expect(authenticateRun(withToken(null), run.id)).rejects.toMatchObject({ status: 401 });
      await expect(authenticateRun(withToken("run_wrong"), run.id)).rejects.toMatchObject({ status: 401 });
      await expect(authenticateRun(withToken(other.token), run.id)).rejects.toMatchObject({ status: 401 }); // another run's token
      await getDb()
        .update(workflowExecutions)
        .set({ input: { ...run.input, tokenIssuedAt: new Date(Date.now() - 31 * 60_000).toISOString() } })
        .where(eq(workflowExecutions.id, run.id));
      await expect(authenticateRun(withToken(token), run.id)).rejects.toMatchObject({ status: 401, code: "token_expired" });
    });

    it("an app-started run can be claimed by n8n exactly once (duplicate webhook delivery)", async () => {
      const { run, token } = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "app-1", trigger: "app", issueToken: false });
      expect(token).toBeNull();
      expect(run.status).toBe("pending");
      const [c1, c2] = await Promise.all([claimRun(run.id, { workflowKey: "lead_qualification", leadId: leadA }), claimRun(run.id, { workflowKey: "lead_qualification", leadId: leadA })]);
      expect([c1.replay, c2.replay].sort()).toEqual([false, true]);
      expect([c1.token, c2.token].filter(Boolean)).toHaveLength(1);
      expect(await captureError(claimRun(run.id, { workflowKey: "outreach_generation", leadId: leadA }))).toBeInstanceOf(ConflictError);
    });
  });

  describe("steps", () => {
    it("qualify step runs once; retries and concurrent duplicates replay the stored result", async () => {
      const { run } = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "q-1", trigger: "n8n", issueToken: true });
      const before = (await getDb().select().from(qualificationResults).where(eq(qualificationResults.leadId, leadA))).length;
      const [r1, r2] = await Promise.allSettled([runQualifyStep(run), runQualifyStep(run)]);
      const ok = [r1, r2].filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<Record<string, unknown>>).value);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      const retry = await runQualifyStep((await getRun(A, run.id))!);
      expect(retry).toMatchObject({ replay: true, qualificationResultId: ok[0].qualificationResultId });
      const after = (await getDb().select().from(qualificationResults).where(eq(qualificationResults.leadId, leadA))).length;
      expect(after - before).toBe(1); // exactly one AI qualification despite 3 calls
    });

    it("outreach step requires a qualification, then creates one draft awaiting approval", async () => {
      const freshLead = (await createLead(A, { firstName: "New", jobTitle: "CTO" })).id;
      const { run: unqualified } = await createRun(A, { workflowKey: "outreach_generation", leadId: freshLead, idempotencyKey: "o-0", trigger: "n8n", issueToken: true });
      expect(await captureError(runOutreachStep(unqualified, email))).toBeInstanceOf(ValidationError);
      expect(await captureError(getRunContext(unqualified, "qualification"))).toBeInstanceOf(ValidationError);

      const { run } = await createRun(A, { workflowKey: "outreach_generation", leadId: leadA, idempotencyKey: "o-1", trigger: "n8n", issueToken: true });
      const first = await runOutreachStep(run, email);
      const second = await runOutreachStep((await getRun(A, run.id))!, email);
      expect(first).toMatchObject({ replay: false, status: "draft", awaitingApproval: true });
      expect(second).toMatchObject({ replay: true, draftId: first.draftId });
      const drafts = await getDb().select().from(outreachDrafts).where(eq(outreachDrafts.id, first.draftId as string));
      expect(drafts).toHaveLength(1);
      expect(drafts[0].approvedAt).toBeNull(); // never auto-approved
    });

    it("context is limited to the run's own lead", async () => {
      const { run } = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "ctx", trigger: "n8n", issueToken: true });
      expect(await getRunContext(run, "lead")).toMatchObject({ id: leadA, name: "Ada" });
      expect(await getRunContext(run, "icp")).toMatchObject({ name: "SaaS" });
    });
  });

  describe("completion and failure reporting", () => {
    it("records success once (idempotent) with duration and a workflow_executed activity", async () => {
      const { run } = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "c-1", trigger: "n8n", issueToken: true });
      const done = await completeRun(run, { status: "succeeded", n8nExecutionId: "n8n-42", summary: { score: 80 } });
      expect(done).toMatchObject({ status: "succeeded", n8nExecutionId: "n8n-42" });
      expect(done.durationMs).toBeGreaterThanOrEqual(0);
      const replayed = await completeRun(done, { status: "failed", error: "late duplicate" });
      expect(replayed.status).toBe("succeeded");
      const acts = await getDb().select().from(activities).where(and(eq(activities.workspaceId, A), eq(activities.type, "workflow_executed")));
      expect(acts.filter((a) => (a.metadata as { runId: string }).runId === run.id)).toHaveLength(1);
      expect(await captureError(runQualifyStep(done))).toBeInstanceOf(ConflictError); // finished runs reject steps
    });

    it("records failures with the failing step, and redacts secrets", async () => {
      const { run } = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "f-1", trigger: "n8n", issueToken: true });
      const failed = await completeRun(run, { status: "failed", failedStep: "AI Qualification", error: "upstream said Bearer sk-FAKEKEY000000000" });
      expect(failed.status).toBe("failed");
      expect(failed.errorMessage).toContain("[AI Qualification]");
      expect(failed.errorMessage).not.toContain("FAKEKEY000000000");
    });

    it("marks runs that never report back as timed out", async () => {
      const { run } = await createRun(A, { workflowKey: "lead_qualification", leadId: leadA, idempotencyKey: "stale", trigger: "app", issueToken: false });
      await getDb().update(workflowExecutions).set({ createdAt: new Date(Date.now() - 40 * 60_000) }).where(eq(workflowExecutions.id, run.id));
      await expireStaleRuns(A);
      expect(await getRun(A, run.id)).toMatchObject({ status: "failed", errorMessage: expect.stringContaining("Timed out") });
    });
  });

  describe("triggering n8n (fake n8n endpoint)", () => {
    it("posts to the workflow webhook with the auth header; a duplicate trigger never calls n8n twice", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      const first = await triggerWorkflow(A, "lead_qualification", { leadId: leadA, idempotencyKey: "click-1" }, fetchImpl);
      const dup = await triggerWorkflow(A, "lead_qualification", { leadId: leadA, idempotencyKey: "click-1" }, fetchImpl);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const [url, init] = fetchImpl.mock.calls[0];
      expect(url).toBe("https://n8n.example.test/webhook/gtm-lead-qualification");
      expect((init!.headers as Record<string, string>)["X-GTM-Webhook-Token"]).toBe(process.env.N8N_WEBHOOK_SECRET);
      expect(JSON.parse(String(init!.body))).toMatchObject({ runId: first.run.id, leadId: leadA, callbackBaseUrl: "https://app.example.test" });
      expect(dup).toMatchObject({ replay: true, run: { id: first.run.id } });
    });

    it("retries when n8n is down (3 attempts), then records the failure", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => {
        throw new Error("ECONNREFUSED");
      });
      const result = await triggerWorkflow(A, "lead_qualification", { leadId: leadA, idempotencyKey: "down-1" }, fetchImpl);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(result.run).toMatchObject({ status: "failed", errorMessage: expect.stringContaining("Could not reach n8n") });
    });

    it("does not retry a 4xx (wrong path or credentials)", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ message: "Authorization data is wrong!" }), { status: 403 }));
      const result = await triggerWorkflow(A, "outreach_generation", { leadId: leadA, idempotencyKey: "bad-auth" }, fetchImpl);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(result.run.errorMessage).toContain("HTTP 403");
    });
  });

  it("isolates workspaces: B can't see or read A's runs", async () => {
    const runsA = await listRuns(A);
    expect(runsA.length).toBeGreaterThan(0);
    expect(await listRuns(B)).toEqual([]);
    expect(await getRun(B, runsA[0].id)).toBeNull();
  });
});
