// @vitest-environment node
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companies, leads } from "@/db/schema";
import { leadListQuerySchema } from "@/lib/validation/leads";
import { ConflictError, NotFoundError, ValidationError, fromDatabaseError } from "@/server/errors";
import { createLead, deleteLead, getLead, listLeads, updateLead } from "@/server/leads";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;
const query = (q: Record<string, string> = {}) => leadListQuerySchema.parse(q);

describe.skipIf(!enabled)("leads (integration)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;
  let acmeId: string;
  let otherWorkspaceCompanyId: string;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const db = getDb();
    [{ id: acmeId }] = await db.insert(companies).values({ workspaceId: A, name: "Acme Corp", domain: "acme.example" }).returning({ id: companies.id });
    [{ id: otherWorkspaceCompanyId }] = await db.insert(companies).values({ workspaceId: B, name: "Other Co" }).returning({ id: companies.id });
  });
  afterAll(async () => cleanup?.());

  it("creates a lead and records a lead_created activity in the same transaction", async () => {
    const lead = await createLead(A, { firstName: "Jane", lastName: "Doe", email: "jane@acme.example", companyId: acmeId, jobTitle: "CTO" });
    expect(lead).toMatchObject({ firstName: "Jane", status: "new", source: "manual", company: { id: acmeId, name: "Acme Corp" } });
    const acts = await getDb().select().from(activities).where(and(eq(activities.workspaceId, A), eq(activities.leadId, lead.id)));
    expect(acts.map((a) => a.type)).toEqual(["lead_created"]);
  });

  it("rejects a duplicate email in the same workspace, case-insensitively", async () => {
    const error = await captureError(createLead(A, { email: "JANE@acme.example" }));
    const mapped = fromDatabaseError(error);
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped?.fields?.email).toMatch(/already exists/);
  });

  it("allows the same email in a different workspace", async () => {
    await expect(createLead(B, { email: "jane@acme.example" })).resolves.toMatchObject({ email: "jane@acme.example" });
  });

  it("searches by name, email and company name; filters and paginates", async () => {
    await createLead(A, { firstName: "Bob", lastName: "Stone", email: "bob@globex.example", status: "contacted" });
    await createLead(A, { firstName: "Carla", email: "carla@acme.example", companyId: acmeId, status: "qualified" });

    expect((await listLeads(A, query({ search: "jane doe" }))).items.map((l) => l.firstName)).toEqual(["Jane"]);
    expect((await listLeads(A, query({ search: "GLOBEX" }))).items.map((l) => l.firstName)).toEqual(["Bob"]);
    expect((await listLeads(A, query({ search: "acme corp" }))).total).toBe(2);
    expect((await listLeads(A, query({ status: "contacted" }))).items.map((l) => l.firstName)).toEqual(["Bob"]);
    expect((await listLeads(A, query({ search: "100%_" }))).total).toBe(0); // wildcards matched literally

    const page1 = await listLeads(A, query({ pageSize: "2", sort: "created_asc" }));
    const page2 = await listLeads(A, query({ pageSize: "2", page: "2", sort: "created_asc" }));
    expect(page1.total).toBe(3);
    expect(page1.items.map((l) => l.firstName)).toEqual(["Jane", "Bob"]);
    expect(page2.items.map((l) => l.firstName)).toEqual(["Carla"]);
  });

  it("filters by score bucket and sorts by score with unscored leads last", async () => {
    // Scores are written by AI qualification (Phase 4); set them directly here.
    await getDb().update(leads).set({ icpScore: 85 }).where(and(eq(leads.workspaceId, A), eq(leads.firstName, "Bob")));
    await getDb().update(leads).set({ icpScore: 45 }).where(and(eq(leads.workspaceId, A), eq(leads.firstName, "Carla")));

    expect((await listLeads(A, query({ score: "80-100" }))).items.map((l) => l.firstName)).toEqual(["Bob"]);
    expect((await listLeads(A, query({ score: "unscored" }))).items.map((l) => l.firstName)).toEqual(["Jane"]);
    expect((await listLeads(A, query({ sort: "score_desc" }))).items.map((l) => l.icpScore)).toEqual([85, 45, null]);
    expect((await listLeads(A, query({ sort: "score_asc" }))).items.map((l) => l.icpScore)).toEqual([45, 85, null]);
  });

  it("updates a lead, logging status changes, and skips no-op updates", async () => {
    const [jane] = (await listLeads(A, query({ search: "jane" }))).items;
    const updated = await updateLead(A, jane.id, { status: "contacted", city: "Berlin" });
    expect(updated).toMatchObject({ status: "contacted", city: "Berlin" });

    await updateLead(A, jane.id, { city: "Berlin" }); // no change → no activity
    const acts = await getDb().select({ type: activities.type, metadata: activities.metadata }).from(activities).where(eq(activities.leadId, jane.id));
    expect(acts.map((a) => a.type).sort()).toEqual(["lead_created", "lead_status_changed"]);
    expect(acts.find((a) => a.type === "lead_status_changed")?.metadata).toMatchObject({ from: "new", to: "contacted" });
  });

  it("refuses an update that would leave the lead with no identity", async () => {
    const lead = await createLead(A, { email: "only-email@x.example" });
    const error = await captureError(updateLead(A, lead.id, { email: null }));
    expect(error).toBeInstanceOf(ValidationError);
  });

  describe("workspace isolation", () => {
    it("cannot read, update or delete another workspace's lead", async () => {
      const [jane] = (await listLeads(A, query({ search: "jane" }))).items;
      expect(await getLead(B, jane.id)).toBeNull();
      expect(await captureError(updateLead(B, jane.id, { city: "Hacked" }))).toBeInstanceOf(NotFoundError);
      expect(await captureError(deleteLead(B, jane.id))).toBeInstanceOf(NotFoundError);
      expect((await getLead(A, jane.id))?.city).toBe("Berlin");
    });

    it("never lists another workspace's leads", async () => {
      const inB = await listLeads(B, query());
      expect(inB.items.every((l) => l.email === "jane@acme.example" && l.firstName === null)).toBe(true);
      expect(inB.total).toBe(1);
    });

    it("cannot link a lead to another workspace's company (create or update)", async () => {
      const createErr = await captureError(createLead(A, { firstName: "X", companyId: otherWorkspaceCompanyId }));
      expect(createErr).toBeInstanceOf(ValidationError);
      const [jane] = (await listLeads(A, query({ search: "jane" }))).items;
      const updateErr = await captureError(updateLead(A, jane.id, { companyId: otherWorkspaceCompanyId }));
      expect(updateErr).toBeInstanceOf(ValidationError);
    });
  });

  it("deletes a lead but keeps its activity history", async () => {
    const lead = await createLead(A, { firstName: "Temp", email: "temp@x.example" });
    await deleteLead(A, lead.id);
    expect(await getLead(A, lead.id)).toBeNull();
    const [deleted] = await getDb()
      .select()
      .from(activities)
      .where(and(eq(activities.workspaceId, A), eq(activities.type, "lead_deleted")));
    expect(deleted).toMatchObject({ leadId: null, description: 'Lead "Temp" was deleted' });
  });
});
