// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import {
  companies,
  companyEnrichments,
  integrations,
  integrationSyncLogs,
  leadExternalLinks,
  leads,
  outreachDrafts,
  qualificationResults,
  workflowExecutions,
  workflows,
} from "@/db/schema";
import { createTestWorkspaces } from "@/test/db-fixtures";

import { getAnalyticsMetrics } from "./analytics";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;

describe.skipIf(!enabled)("analytics (integration): real aggregates, workspace-scoped", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const db = getDb();
    for (const w of [A, B]) {
      const [c] = await db.insert(companies).values({ workspaceId: w, name: "Acme" }).returning({ id: companies.id });
      const [l1, l2] = await db
        .insert(leads)
        .values([
          { workspaceId: w, firstName: "A", email: `a@${w}.example`, companyId: c.id },
          { workspaceId: w, firstName: "B", email: `b@${w}.example` },
        ])
        .returning({ id: leads.id });
      const qr = { score: 70, category: "medium_fit" as const, reasoning: "r", recommendedAction: "a", model: "m", promptVersion: "v", inputSnapshot: {} };
      await db.insert(qualificationResults).values([
        { ...qr, leadId: l1.id, provider: "gemini" },
        { ...qr, leadId: l1.id, provider: "gemini" },
        { ...qr, leadId: l2.id, provider: "openai" },
      ]);
      await db.insert(outreachDrafts).values([
        { leadId: l1.id, channel: "email", body: "x", status: "approved", approvedAt: new Date() },
        { leadId: l1.id, channel: "email", body: "y", status: "draft" },
        { leadId: l2.id, channel: "linkedin_connection", body: "z", status: "rejected" },
      ]);
      await db.insert(companyEnrichments).values([
        {
          companyId: c.id,
          provider: "clay",
          status: "succeeded",
          fieldsUpdated: ["industry", "city"],
          payload: { routineRunId: "r1", credits: { runDelta: 0.5 } },
        },
        { companyId: c.id, provider: "clay", status: "failed", fieldsUpdated: [], payload: { routineRunId: "r2", credits: { runDelta: 0.5 } } },
      ]);
      const [integ] = await db.insert(integrations).values({ workspaceId: w, provider: "hubspot", status: "connected" }).returning({ id: integrations.id });
      await db.insert(leadExternalLinks).values({ leadId: l1.id, integrationId: integ.id, externalId: `c-${w}` });
      await db.insert(integrationSyncLogs).values([
        { integrationId: integ.id, leadId: l1.id, direction: "push", operation: "create", status: "succeeded" },
        { integrationId: integ.id, leadId: l1.id, direction: "push", operation: "update", status: "succeeded" },
        { integrationId: integ.id, leadId: l2.id, direction: "push", operation: "create", status: "failed" },
        { integrationId: integ.id, direction: "pull", operation: "lookup", status: "succeeded" },
      ]);
      const [wf] = await db
        .insert(workflows)
        .values({ workspaceId: w, key: "lead_qualification", name: "Lead qualification", webhookPath: "x" })
        .returning({ id: workflows.id });
      await db.insert(workflowExecutions).values([
        { workflowId: wf.id, leadId: l1.id, status: "succeeded" },
        { workflowId: wf.id, leadId: l1.id, status: "failed" },
        { workflowId: wf.id, leadId: l2.id, status: "running" },
      ]);
    }
  });
  afterAll(async () => cleanup?.());

  it("counts exactly this workspace's rows", async () => {
    const a = await getAnalyticsMetrics(A);
    expect(a.qualification).toEqual({
      runs: 3,
      leadsScored: 2,
      byProvider: [
        { key: "gemini", count: 2 },
        { key: "openai", count: 1 },
      ],
    });
    expect(a.enrichment).toEqual({ succeeded: 1, failed: 1, inProgress: 0, companiesEnriched: 1, fieldsFilled: 2, creditsObserved: 1 });
    expect(a.outreach.total).toBe(3);
    expect(Object.fromEntries(a.outreach.byStatus.map((d) => [d.key, d.count]))).toEqual({ approved: 1, draft: 1, rejected: 1 });
    expect(a.crm).toEqual({ connected: true, contactsLinked: 1, succeeded: 2, failed: 1, inProgress: 0, created: 1, updated: 1 }); // lookups excluded
    expect(a.workflows.byWorkflow).toEqual([{ key: "lead_qualification", name: "Lead qualification", succeeded: 1, failed: 1, inProgress: 1 }]);
    expect(a.leadsByWeek).toHaveLength(8);
    expect(a.leadsByWeek.at(-1)!.count).toBe(2);
  });

  it("returns zeros (not errors) for an empty workspace", async () => {
    const extra = await createTestWorkspaces(1);
    try {
      const a = await getAnalyticsMetrics(extra.ids[0]);
      expect(a.qualification.runs).toBe(0);
      expect(a.enrichment).toMatchObject({ succeeded: 0, failed: 0, creditsObserved: 0 });
      expect(a.crm.connected).toBeNull();
      expect(a.outreach.total).toBe(0);
      expect(a.workflows.byWorkflow).toEqual([]);
    } finally {
      await extra.cleanup();
    }
  });
});
