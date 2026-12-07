// @vitest-environment node
/**
 * Integration tests against the real database. They verify that the
 * constraints, cascades and triggers behave as designed.
 * Run with: npm run test:db  (needs DATABASE_URL in .env.local)
 *
 * Everything is created inside a throwaway workspace that is deleted at the
 * end; ON DELETE CASCADE removes all child rows with it.
 */
import { existsSync } from "node:fs";

import { neon } from "@neondatabase/serverless";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "@/db/schema";

// Next's loadEnvConfig skips .env.local when NODE_ENV=test, so load it explicitly.
if (!process.env.DATABASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");
const enabled = !!process.env.DATABASE_URL && process.env.RUN_DB_TESTS === "1";
const { users, workspaces, companies, leads, outreachDrafts, qualificationResults, icpProfiles, activities } =
  schema;

/** Postgres error code of a failed query (drizzle wraps the driver error in `cause`). */
async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
}

describe.skipIf(!enabled)("database integration", () => {
  const db = enabled ? drizzle({ client: neon(process.env.DATABASE_URL!), schema }) : (null as never);
  const tag = `test-${Date.now()}`;
  let ownerId: string;
  let workspaceId: string;

  beforeAll(async () => {
    [{ id: ownerId }] = await db
      .insert(users)
      .values({ email: `${tag}@example.test` })
      .returning({ id: users.id });
    [{ id: workspaceId }] = await db
      .insert(workspaces)
      .values({ name: tag, slug: tag, ownerId })
      .returning({ id: workspaces.id });
  });

  afterAll(async () => {
    if (!workspaceId) return;
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(users).where(eq(users.id, ownerId));
  });

  it("generates time-ordered UUIDv7 ids from the app", async () => {
    const [a] = await db.insert(leads).values({ workspaceId, firstName: "A" }).returning({ id: leads.id });
    const [b] = await db.insert(leads).values({ workspaceId, firstName: "B" }).returning({ id: leads.id });
    expect(a.id[14]).toBe("7"); // version nibble
    expect(a.id < b.id).toBe(true);
  });

  it("rejects duplicate lead emails in a workspace, case-insensitively", async () => {
    await db.insert(leads).values({ workspaceId, email: "Jane@Acme.example" });
    const code = await pgErrorCode(db.insert(leads).values({ workspaceId, email: "jane@acme.EXAMPLE" }));
    expect(code).toBe("23505"); // unique_violation
  });

  it("rejects a lead with no identifying information", async () => {
    expect(await pgErrorCode(db.insert(leads).values({ workspaceId }))).toBe("23514"); // check_violation
  });

  it("rejects ICP scores outside 0–100", async () => {
    const code = await pgErrorCode(db.insert(leads).values({ workspaceId, firstName: "X", icpScore: 101 }));
    expect(code).toBe("23514");
  });

  it("allows only one active ICP profile per workspace", async () => {
    await db.insert(icpProfiles).values({ workspaceId, name: "Primary", isActive: true });
    const code = await pgErrorCode(
      db.insert(icpProfiles).values({ workspaceId, name: "Second", isActive: true }),
    );
    expect(code).toBe("23505");
  });

  it("rejects an invalid employee range on an ICP profile", async () => {
    const code = await pgErrorCode(
      db.insert(icpProfiles).values({ workspaceId, name: "Bad range", minEmployees: 500, maxEmployees: 50 }),
    );
    expect(code).toBe("23514");
  });

  it("blocks approving a draft without an approval timestamp (human-in-the-loop)", async () => {
    const [lead] = await db.insert(leads).values({ workspaceId, firstName: "Draft" }).returning({ id: leads.id });
    const approve = db
      .insert(outreachDrafts)
      .values({ leadId: lead.id, channel: "email", body: "Hi", status: "approved" });
    expect(await pgErrorCode(approve)).toBe("23514");

    const ok = await db
      .insert(outreachDrafts)
      .values({ leadId: lead.id, channel: "email", body: "Hi", status: "approved", approvedAt: new Date() })
      .returning({ id: outreachDrafts.id });
    expect(ok).toHaveLength(1);
  });

  it("keeps leads but clears company_id when a company is deleted", async () => {
    const [company] = await db
      .insert(companies)
      .values({ workspaceId, name: "Acme", domain: "acme.example" })
      .returning({ id: companies.id });
    const [lead] = await db
      .insert(leads)
      .values({ workspaceId, firstName: "Kept", companyId: company.id })
      .returning({ id: leads.id });

    await db.delete(companies).where(eq(companies.id, company.id));
    const [after] = await db.select({ companyId: leads.companyId }).from(leads).where(eq(leads.id, lead.id));
    expect(after.companyId).toBeNull();
  });

  it("cascades qualification history when a lead is deleted, but keeps activity history", async () => {
    const [lead] = await db.insert(leads).values({ workspaceId, firstName: "Gone" }).returning({ id: leads.id });
    await db.insert(qualificationResults).values({
      leadId: lead.id,
      score: 80,
      category: "high_fit",
      reasoning: "test",
      recommendedAction: "test",
      provider: "test",
      model: "test",
      promptVersion: "v0",
      inputSnapshot: {},
    });
    const [activity] = await db
      .insert(activities)
      .values({ workspaceId, leadId: lead.id, type: "lead_created", description: "test" })
      .returning({ id: activities.id });

    await db.delete(leads).where(eq(leads.id, lead.id));

    const results = await db
      .select()
      .from(qualificationResults)
      .where(eq(qualificationResults.leadId, lead.id));
    expect(results).toHaveLength(0);
    const [kept] = await db
      .select({ leadId: activities.leadId })
      .from(activities)
      .where(eq(activities.id, activity.id));
    expect(kept.leadId).toBeNull();
  });

  it("updates updated_at via trigger, even for raw SQL updates", async () => {
    const [lead] = await db
      .insert(leads)
      .values({ workspaceId, firstName: "Trigger" })
      .returning({ id: leads.id, updatedAt: leads.updatedAt });
    await db.execute(sql`select pg_sleep(0.05)`);
    await db.execute(sql`update leads set notes = 'raw' where id = ${lead.id}`);
    const [after] = await db.select({ updatedAt: leads.updatedAt }).from(leads).where(eq(leads.id, lead.id));
    expect(after.updatedAt.getTime()).toBeGreaterThan(lead.updatedAt.getTime());
  });
});
