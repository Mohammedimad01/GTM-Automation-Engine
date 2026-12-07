// @vitest-environment node
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, icpProfiles } from "@/db/schema";
import { icpCreateSchema } from "@/lib/validation/icp";
import { ConflictError, NotFoundError, fromDatabaseError } from "@/server/errors";
import {
  activateIcpProfile,
  createIcpProfile,
  deactivateIcpProfile,
  deleteIcpProfile,
  getActiveIcp,
  getIcpProfile,
  listIcpProfiles,
  updateIcpProfile,
} from "@/server/icp";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;
const input = (x: Record<string, unknown>) => icpCreateSchema.parse(x);

describe.skipIf(!enabled)("ICP profiles (integration)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
  });
  afterAll(async () => cleanup?.());

  it("normalizes list fields and auto-activates the first profile", async () => {
    const p = await createIcpProfile(
      A,
      input({ name: "Mid-market SaaS", targetIndustries: "Software, fintech,  Software", minEmployees: "50", maxEmployees: "1,000", targetJobTitles: ["VP Sales"] }),
    );
    expect(p).toMatchObject({ isActive: true, targetIndustries: ["Software", "fintech"], minEmployees: 50, maxEmployees: 1000 });
    const [act] = await getDb().select().from(activities).where(and(eq(activities.workspaceId, A), eq(activities.type, "icp_profile_updated")));
    expect(act.description).toBe('ICP profile "Mid-market SaaS" was created and activated');
  });

  it("creates later profiles inactive, and activation switches the active profile in one transaction", async () => {
    const second = await createIcpProfile(A, input({ name: "Enterprise", minEmployees: 1000 }));
    expect(second.isActive).toBe(false);
    await activateIcpProfile(A, second.id);
    const all = await listIcpProfiles(A);
    expect(all.filter((p) => p.isActive).map((p) => p.name)).toEqual(["Enterprise"]);
    expect((await getActiveIcp(A))?.id).toBe(second.id);
  });

  it("can deactivate, leaving no active profile", async () => {
    const active = (await getActiveIcp(A))!;
    await deactivateIcpProfile(A, active.id);
    expect(await getActiveIcp(A)).toBeNull();
  });

  it("validates ranges and unique names", async () => {
    expect(icpCreateSchema.safeParse({ name: "x", minEmployees: 500, maxEmployees: 10 }).success).toBe(false);
    const [first] = await listIcpProfiles(A);
    await expect(updateIcpProfile(A, first.id, { maxEmployees: 1 })).rejects.toThrow(/greater than or equal/);
    expect(fromDatabaseError(await captureError(createIcpProfile(A, input({ name: "Enterprise" }))))).toBeInstanceOf(ConflictError);
  });

  it("isolates workspaces: B can't read, change, activate or delete A's profiles", async () => {
    const [p] = await listIcpProfiles(A);
    expect(await getIcpProfile(B, p.id)).toBeNull();
    expect(await captureError(updateIcpProfile(B, p.id, { name: "x" }))).toBeInstanceOf(NotFoundError);
    expect(await captureError(activateIcpProfile(B, p.id))).toBeInstanceOf(NotFoundError);
    expect(await captureError(deleteIcpProfile(B, p.id))).toBeInstanceOf(NotFoundError);
    expect(await listIcpProfiles(B)).toEqual([]);
    // A profile active in B doesn't affect A.
    await createIcpProfile(B, input({ name: "B profile" }));
    expect(await getActiveIcp(A)).toBeNull();
  });

  it("deletes a profile", async () => {
    const p = await createIcpProfile(A, input({ name: "Temp" }));
    await deleteIcpProfile(A, p.id);
    expect(await getDb().select().from(icpProfiles).where(eq(icpProfiles.id, p.id))).toEqual([]);
  });
});
