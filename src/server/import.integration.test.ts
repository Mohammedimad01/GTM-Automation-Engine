// @vitest-environment node
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companies, leads } from "@/db/schema";
import { parseCsv } from "@/lib/csv";
import { autoMapColumns } from "@/lib/import/fields";
import type { DuplicateStrategy } from "@/lib/import/types";
import { importLeadsCsv } from "@/server/import";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;

const FILE = [
  "First Name,Last Name,Email,Title,Company,Website,Industry,Employees",
  "Ann,Lee,ann@new.example,CEO,Acme,https://acme.example,Software,100", // matches existing company by domain
  "Ben,Ko,ben@new.example,CTO,Globex,globex.example,Manufacturing,51-200", // new company (warning on employees)
  "Cy,Ng,cy@new.example,VP,Globex,www.globex.example,,", // same new company → created once
  "Ann,Duplicate,ANN@new.example,,,,,", // in-file duplicate of row 2
  "Dee,Old,existing@lead.example,Director,,,,", // already in workspace A
  "Bad,Email,not-an-email,,,,,", // invalid
  "Eve,OtherWs,only-in-b@lead.example,,,,,", // exists only in workspace B → must be created in A
].join("\n");

describe.skipIf(!enabled)("CSV import (integration)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;
  const run = (csvText: string, strategy: DuplicateStrategy, dryRun: boolean) => {
    const csv = parseCsv(csvText);
    return importLeadsCsv(A, { csv, mapping: autoMapColumns(csv.headers), strategy, fileName: "test.csv", dryRun });
  };
  const leadCount = async (ws: string) => (await getDb().select({ n: count() }).from(leads).where(eq(leads.workspaceId, ws)))[0].n;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const db = getDb();
    await db.insert(companies).values({ workspaceId: A, name: "Acme Inc", domain: "acme.example" });
    await db.insert(leads).values({ workspaceId: A, firstName: "Dee", email: "existing@lead.example", jobTitle: "Manager", city: "Paris" });
    await db.insert(leads).values({ workspaceId: B, email: "only-in-b@lead.example" });
  });
  afterAll(async () => cleanup?.());

  it("dry run classifies every row and writes nothing", async () => {
    const before = await leadCount(A);
    const result = await run(FILE, "skip", true);
    expect(result.committed).toBe(false);
    expect(result.summary).toEqual({
      totalRows: 7,
      toCreate: 4,
      toUpdate: 0,
      skippedExisting: 1,
      skippedDuplicates: 1,
      invalid: 1,
      withWarnings: 1,
      companiesToCreate: 1,
      companiesMatched: 1,
    });
    expect(result.rows.map((r) => [r.rowNumber, r.action])).toEqual([
      [2, "create"],
      [3, "create"],
      [4, "create"],
      [5, "skip_duplicate"],
      [6, "skip_existing"],
      [7, "invalid"],
      [8, "create"],
    ]);
    expect(result.rows[3].duplicateOfRow).toBe(2);
    expect(result.rows[5].errors).toEqual(["Email: Enter a valid email address"]);
    expect(await leadCount(A)).toBe(before);
  });

  it("commits creates, company matching/creation and one import activity", async () => {
    const result = await run(FILE, "skip", false);
    expect(result.committed).toBe(true);

    const db = getDb();
    const imported = await db.select().from(leads).where(and(eq(leads.workspaceId, A), eq(leads.source, "csv_import")));
    expect(imported.map((l) => l.email).sort()).toEqual(["ann@new.example", "ben@new.example", "cy@new.example", "only-in-b@lead.example"]);

    const comps = await db.select().from(companies).where(eq(companies.workspaceId, A));
    expect(comps.map((c) => [c.name, c.domain, c.employeeCount]).sort()).toEqual([
      ["Acme Inc", "acme.example", null], // existing company linked, NOT modified
      ["Globex", "globex.example", null], // created once; "51-200" not guessed
    ]);
    const acme = comps.find((c) => c.name === "Acme Inc")!;
    expect(imported.find((l) => l.email === "ann@new.example")?.companyId).toBe(acme.id);

    const [act] = await db.select().from(activities).where(and(eq(activities.workspaceId, A), eq(activities.type, "leads_imported")));
    expect(act.description).toBe('Imported "test.csv": 4 created, 2 skipped, 1 invalid');
    expect(act.metadata).toMatchObject({ fileName: "test.csv", toCreate: 4 });

    // Workspace B is untouched.
    expect(await leadCount(B)).toBe(1);
  });

  it("re-importing the same file with 'skip' creates nothing (idempotent)", async () => {
    const before = await leadCount(A);
    const result = await run(FILE, "skip", false);
    expect(result.summary.toCreate).toBe(0);
    expect(result.summary.skippedExisting).toBe(5);
    expect(await leadCount(A)).toBe(before);
  });

  it("'update' fills in changed values but never erases with blanks", async () => {
    const csv = ["Email,Title,City,Company", "existing@lead.example,VP Sales,,Acme"].join("\n");
    const dry = await run(csv, "update", true);
    expect(dry.summary).toMatchObject({ toUpdate: 1, toCreate: 0 });
    await run(csv, "update", false);
    const [dee] = await getDb().select().from(leads).where(and(eq(leads.workspaceId, A), eq(leads.email, "existing@lead.example")));
    expect(dee).toMatchObject({ jobTitle: "VP Sales", city: "Paris", firstName: "Dee", source: "manual" });
    expect(dee.companyId).not.toBeNull();

    // Same data again → nothing to change → reported as skipped, not updated.
    expect((await run(csv, "update", true)).summary).toMatchObject({ toUpdate: 0, skippedExisting: 1 });
  });

  it("uses one all-or-nothing transaction (a failing statement saves nothing)", async () => {
    const db = getDb();
    const before = await leadCount(A);
    const error = await captureError(
      db.batch([
        db.insert(leads).values({ workspaceId: A, email: "atomic-1@x.example" }),
        db.insert(leads).values({ workspaceId: A, firstName: "Bad", icpScore: 500 }), // violates check constraint
      ]),
    );
    expect(error).toBeTruthy();
    expect(await leadCount(A)).toBe(before);
  });
});
