// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { companies, leads } from "@/db/schema";
import { getDashboardMetrics } from "@/server/dashboard";
import { createTestWorkspaces } from "@/test/db-fixtures";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;

describe.skipIf(!enabled)("dashboard metrics (integration)", () => {
  let A: string;
  let B: string;
  let EMPTY: string;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(3);
    [A, B, EMPTY] = ws.ids;
    cleanup = ws.cleanup;
    const db = getDb();
    const [sw, mfg] = await db
      .insert(companies)
      .values([
        { workspaceId: A, name: "Soft", industry: "Software" },
        { workspaceId: A, name: "Mfg", industry: "Manufacturing" },
      ])
      .returning({ id: companies.id });
    const [otherWsCompany] = await db.insert(companies).values({ workspaceId: B, name: "B Co", industry: "Secret" }).returning({ id: companies.id });
    await db.insert(leads).values([
      { workspaceId: A, firstName: "a", companyId: sw.id, status: "qualified", icpScore: 90, fitCategory: "high_fit", source: "csv_import" },
      { workspaceId: A, firstName: "b", companyId: sw.id, status: "won", icpScore: 70, fitCategory: "medium_fit", source: "csv_import" },
      { workspaceId: A, firstName: "c", companyId: mfg.id, status: "new", source: "manual" },
      { workspaceId: A, firstName: "d", status: "disqualified", icpScore: 20, fitCategory: "not_a_fit", source: "manual" },
      // Cross-workspace link inserted directly (bypassing the app): must not leak "Secret".
      { workspaceId: A, firstName: "e", companyId: otherWsCompany.id, source: "manual" },
      { workspaceId: B, firstName: "z", status: "qualified", icpScore: 10, source: "api" },
    ]);
  });
  afterAll(async () => cleanup?.());

  it("computes totals from the database", async () => {
    const m = await getDashboardMetrics(A);
    expect(m.totals).toEqual({ leads: 5, qualifiedLeads: 2, highFitLeads: 1, scoredLeads: 3, averageIcpScore: 60, companies: 2 });
  });

  it("breaks down leads by industry, source and fit category", async () => {
    const m = await getDashboardMetrics(A);
    expect(m.leadsByIndustry).toEqual([
      { key: "Software", count: 2 },
      { key: "Manufacturing", count: 1 },
      { key: "__unknown__", count: 2 },
    ]);
    expect(m.leadsBySource).toEqual([
      { key: "manual", count: 3 },
      { key: "csv_import", count: 2 },
    ]);
    expect(m.qualification).toEqual([
      { key: "high_fit", count: 1 },
      { key: "medium_fit", count: 1 },
      { key: "low_fit", count: 0 },
      { key: "not_a_fit", count: 1 },
      { key: "unscored", count: 2 },
    ]);
  });

  it("returns honest zeros and a null average for an empty workspace", async () => {
    const m = await getDashboardMetrics(EMPTY);
    expect(m.totals).toEqual({ leads: 0, qualifiedLeads: 0, highFitLeads: 0, scoredLeads: 0, averageIcpScore: null, companies: 0 });
    expect(m.leadsByIndustry).toEqual([]);
    expect(m.recentActivity).toEqual([]);
  });

  it("never counts another workspace's data", async () => {
    const m = await getDashboardMetrics(B);
    expect(m.totals.leads).toBe(1);
    expect(m.leadsBySource).toEqual([{ key: "api", count: 1 }]);
  });
});
