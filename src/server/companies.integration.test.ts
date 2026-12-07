// @vitest-environment node
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companyEnrichments, leads } from "@/db/schema";
import { companyCreateSchema, companyListQuerySchema } from "@/lib/validation/companies";
import { createCompany, deleteCompany, getCompany, listCompanies, listEnrichments, listIndustries, updateCompany } from "@/server/companies";
import { ConflictError, NotFoundError, fromDatabaseError } from "@/server/errors";
import { createLead, getLead } from "@/server/leads";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;
const q = (x: Record<string, string> = {}) => companyListQuerySchema.parse(x);
const input = (x: Record<string, unknown>) => companyCreateSchema.parse(x);

describe.skipIf(!enabled)("companies (integration)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
  });
  afterAll(async () => cleanup?.());

  it("creates a company with a normalized domain and logs company_created", async () => {
    const acme = await createCompany(A, input({ name: "Acme", website: "https://www.ACME.example/about", industry: "Software", employeeCount: "250" }));
    expect(acme).toMatchObject({ domain: "acme.example", employeeCount: 250, leadCount: 0 });
    const acts = await getDb().select().from(activities).where(eq(activities.companyId, acme.id));
    expect(acts.map((a) => a.type)).toEqual(["company_created"]);
  });

  it("rejects a duplicate domain in the same workspace (any casing), allows it in another", async () => {
    const mapped = fromDatabaseError(await captureError(createCompany(A, input({ name: "Acme 2", domain: "Acme.Example" }))));
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped?.fields?.domain).toMatch(/already exists/);
    await expect(createCompany(B, input({ name: "Acme (B)", domain: "acme.example" }))).resolves.toBeTruthy();
  });

  it("lists with lead counts, search, industry filter and sorting", async () => {
    const globex = await createCompany(A, input({ name: "Globex", domain: "globex.example", industry: "Manufacturing" }));
    const [acme] = (await listCompanies(A, q({ search: "acme" }))).items;
    await createLead(A, { firstName: "L1", companyId: globex.id });
    await createLead(A, { firstName: "L2", companyId: globex.id });
    await createLead(A, { firstName: "L3", companyId: acme.id });

    const all = await listCompanies(A, q());
    expect(all.items.map((c) => [c.name, c.leadCount])).toEqual([["Acme", 1], ["Globex", 2]]);
    expect((await listCompanies(A, q({ sort: "leads_desc" }))).items[0].name).toBe("Globex");
    expect((await listCompanies(A, q({ search: "GLOBEX.ex" }))).items.map((c) => c.name)).toEqual(["Globex"]);
    expect((await listCompanies(A, q({ industry: "software" }))).items.map((c) => c.name)).toEqual(["Acme"]);
    expect(await listIndustries(A)).toEqual(["Manufacturing", "Software"]);
  });

  it("updates a company", async () => {
    const [acme] = (await listCompanies(A, q({ search: "acme" }))).items;
    expect(await updateCompany(A, acme.id, { industry: "Fintech", employeeCount: null })).toMatchObject({ industry: "Fintech", employeeCount: null });
  });

  it("deletes a company but keeps (unlinks) its leads", async () => {
    const [globex] = (await listCompanies(A, q({ search: "globex" }))).items;
    const leadIds = (await getDb().select({ id: leads.id }).from(leads).where(eq(leads.companyId, globex.id))).map((l) => l.id);
    expect(await deleteCompany(A, globex.id)).toEqual({ id: globex.id, unlinkedLeads: 2 });
    expect(await getCompany(A, globex.id)).toBeNull();
    for (const id of leadIds) expect((await getLead(A, id))?.companyId).toBeNull();
  });

  describe("workspace isolation", () => {
    it("cannot read, update, delete or list another workspace's company", async () => {
      const [acme] = (await listCompanies(A, q({ search: "acme" }))).items;
      expect(await getCompany(B, acme.id)).toBeNull();
      expect(await captureError(updateCompany(B, acme.id, { name: "Hacked" }))).toBeInstanceOf(NotFoundError);
      expect(await captureError(deleteCompany(B, acme.id))).toBeInstanceOf(NotFoundError);
      expect((await listCompanies(B, q())).items.map((c) => c.name)).toEqual(["Acme (B)"]);
      expect((await getCompany(A, acme.id))?.name).toBe("Acme");
    });

    it("only returns enrichment history for the workspace's own company", async () => {
      const [acme] = (await listCompanies(A, q({ search: "acme" }))).items;
      await getDb().insert(companyEnrichments).values({ companyId: acme.id, provider: "manual", status: "succeeded", fieldsUpdated: ["industry"] });
      expect(await listEnrichments(A, acme.id)).toHaveLength(1);
      expect(await listEnrichments(B, acme.id)).toHaveLength(0);
    });

    it("does not count another workspace's leads", async () => {
      const [acme] = (await listCompanies(A, q({ search: "acme" }))).items;
      // A raw cross-workspace link (bypassing the app's checks) must not inflate counts.
      await getDb().insert(leads).values({ workspaceId: B, firstName: "Intruder", companyId: acme.id });
      expect((await getCompany(A, acme.id))?.leadCount).toBe(1);
    });
  });
});
