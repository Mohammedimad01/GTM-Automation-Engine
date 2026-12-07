// @vitest-environment node
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companies, companyEnrichments } from "@/db/schema";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";
import { createFakeClay, fakeEnrichCompanyResult } from "@/test/fake-clay";

import { ClayClient } from "./client";
import { clayUsageSummary, enrichCompanyNow, finalizeClayRun, listCompanyEnrichments, refreshOpenEnrichments, startCompanyEnrichment } from "./enrichment";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;
const clayWith = (fake: ReturnType<typeof createFakeClay>) => new ClayClient({ apiKey: "test-key", fetchImpl: fake.fetchImpl, sleep: async () => {}, minIntervalMs: 0 });

describe.skipIf(!enabled)("Clay company enrichment (integration, fake Clay API)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const db = getDb();
    const rows = await db
      .insert(companies)
      .values([
        { workspaceId: A, name: "Acme (manual)", domain: "acme.example", industry: "Fintech" }, // manual industry must survive
        { workspaceId: A, name: "Globex", domain: "globex.example" },
        { workspaceId: A, name: "No Identifier Ltd" },
        { workspaceId: A, name: "Broken Co", domain: "broken.example" },
        { workspaceId: A, name: "Owner of clash", domain: "taken.example" },
        { workspaceId: A, name: "Clash Co", website: "https://clash.example" },
        { workspaceId: B, name: "Other tenant", domain: "other.example" },
      ])
      .returning({ id: companies.id, name: companies.name });
    for (const r of rows) ids[r.name] = r.id;
  });
  afterAll(async () => cleanup?.());

  it("fills only empty fields, keeps manual values, and records history, credits and activity", async () => {
    const fake = createFakeClay();
    const { enrichment } = await enrichCompanyNow(A, ids["Acme (manual)"], { source: "manual", client: clayWith(fake), pollIntervalMs: 10 });
    expect(enrichment).toMatchObject({ provider: "clay", status: "succeeded" });
    expect(enrichment!.fieldsUpdated).toEqual(expect.arrayContaining(["employeeCount", "city", "country", "description", "website", "linkedinUrl"]));
    expect(enrichment!.payload).toMatchObject({ identifier: "acme.example", plan: { kept: ["industry"] }, credits: { runDelta: 0.5, perCompany: 0.5 } });
    expect(enrichment!.payload!.result).toMatchObject({ employee_count: 320 }); // raw Clay data preserved

    const [acme] = await getDb().select().from(companies).where(eq(companies.id, ids["Acme (manual)"]));
    expect(acme).toMatchObject({ industry: "Fintech", employeeCount: 320, country: "Germany", city: "Berlin" });
    expect(acme.lastEnrichedAt).not.toBeNull();
    const [act] = await getDb().select().from(activities).where(and(eq(activities.companyId, acme.id), eq(activities.type, "company_enriched")));
    expect(act.description).toContain("kept 1 existing value");
  });

  it("overwrites existing values only when asked, and keeps the earlier run in history", async () => {
    const fake = createFakeClay();
    await enrichCompanyNow(A, ids["Acme (manual)"], { source: "manual", overwrite: true, client: clayWith(fake), pollIntervalMs: 10 });
    const [acme] = await getDb().select().from(companies).where(eq(companies.id, ids["Acme (manual)"]));
    expect(acme.industry).toBe("Software Development");
    expect((await listCompanyEnrichments(A, acme.id)).map((e) => e.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("never enriches the same company twice at once (one Clay run for concurrent requests)", async () => {
    const fake = createFakeClay({ pollsUntilComplete: 2 });
    const client = clayWith(fake);
    const results = await Promise.all([1, 2, 3].map(() => startCompanyEnrichment(A, [ids.Globex], { source: "manual", client })));
    expect(fake.state.runRequests).toBe(1);
    expect(results.filter((r) => r.started.length === 1)).toHaveLength(1);
    expect(results.flatMap((r) => r.skipped.map((s) => s.reason))).toEqual(expect.arrayContaining(["An enrichment for this company is already in progress"]));
    // A qualification-time request waits for the in-flight run instead of starting another.
    const waited = await enrichCompanyNow(A, ids.Globex, { source: "qualification", client, timeoutMs: 10_000, pollIntervalMs: 10 });
    expect(waited.enrichment?.status).toBe("succeeded");
    expect(fake.state.runRequests).toBe(1);
  });

  it("bulk: one Clay run for many companies, per-company outcomes, skips without identifier", async () => {
    const fake = createFakeClay({ responses: { "broken.example": "fail", "clash.example": fakeEnrichCompanyResult("clash.example", { domain: "taken.example" }) } });
    const client = clayWith(fake);
    const start = await startCompanyEnrichment(A, [ids["No Identifier Ltd"], ids["Broken Co"], ids["Clash Co"]], { source: "bulk", client });
    expect(start.started).toHaveLength(2);
    expect(start.skipped).toEqual([{ companyId: ids["No Identifier Ltd"], reason: "No domain, website or LinkedIn URL to identify the company" }]);
    expect(fake.state.runRequests).toBe(1);

    let result = await finalizeClayRun(A, start.routineRunId!, client);
    if (!result.done) result = await finalizeClayRun(A, start.routineRunId!, client);
    expect(result).toMatchObject({ done: true, succeeded: 1, failed: 1 });
    // Finalizing again changes nothing (idempotent).
    expect(await finalizeClayRun(A, start.routineRunId!, client)).toMatchObject({ done: true, succeeded: 1, failed: 1 });
    const acts = await getDb().select().from(activities).where(and(eq(activities.companyId, ids["Clash Co"]), eq(activities.type, "company_enriched")));
    expect(acts).toHaveLength(1);

    const [broken] = await listCompanyEnrichments(A, ids["Broken Co"]);
    expect(broken).toMatchObject({ status: "failed", errorMessage: "Clay could not enrich this company: Provider request failed" });
    // The domain already used by another company is not applied (unique per workspace).
    const [clash] = await getDb().select().from(companies).where(eq(companies.id, ids["Clash Co"]));
    expect(clash.domain).toBeNull();
    const [clashRun] = await listCompanyEnrichments(A, ids["Clash Co"]);
    expect(clashRun.payload!.mapped!.warnings.join(" ")).toContain("already belongs to another company");
  });

  it("records a Clay rejection as a failed run and leaves the company untouched", async () => {
    const fake = createFakeClay({ runStatus: 400 });
    const before = (await getDb().select().from(companies).where(eq(companies.id, ids["Broken Co"])))[0];
    expect(await captureError(enrichCompanyNow(A, ids["Broken Co"], { source: "manual", client: clayWith(fake) }))).toMatchObject({ kind: "validation" });
    const [run] = await listCompanyEnrichments(A, ids["Broken Co"]);
    expect(run.status).toBe("failed");
    expect((await getDb().select().from(companies).where(eq(companies.id, ids["Broken Co"])))[0]).toEqual(before);
  });

  it("expires abandoned in-flight claims so a company is never locked forever", async () => {
    await getDb().insert(companyEnrichments).values({ companyId: ids.Globex, provider: "clay", status: "pending", createdAt: new Date(Date.now() - 20 * 60_000) });
    await refreshOpenEnrichments(A, clayWith(createFakeClay()));
    const runs = await listCompanyEnrichments(A, ids.Globex);
    expect(runs.find((r) => r.errorMessage?.startsWith("Timed out"))).toBeTruthy();
  });

  it("summarizes usage with observed credits per run", async () => {
    const s = await clayUsageSummary(A);
    expect(s.runs).toBeGreaterThanOrEqual(6);
    expect(s.creditsObserved).toBeGreaterThan(0);
    expect(s.recent[0].companyName).toBeTruthy();
  });

  it("isolates workspaces", async () => {
    const fake = createFakeClay();
    const start = await startCompanyEnrichment(B, [ids["Acme (manual)"]], { source: "manual", client: clayWith(fake) });
    expect(start).toMatchObject({ started: [], skipped: [{ reason: "Company not found in this workspace" }] });
    expect(fake.state.runRequests).toBe(0);
    expect(await listCompanyEnrichments(B, ids["Acme (manual)"])).toEqual([]);
    expect((await clayUsageSummary(B)).runs).toBe(0);
  });
});
