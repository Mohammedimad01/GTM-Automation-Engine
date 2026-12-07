import "server-only";

import { and, asc, desc, eq, ne } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { icpProfiles } from "@/db/schema";
import type { IcpCreateInput, IcpUpdateInput } from "@/lib/validation/icp";

import { activityInsert } from "./activities";
import { NotFoundError, ValidationError } from "./errors";

export type IcpProfile = typeof icpProfiles.$inferSelect;

export async function listIcpProfiles(workspaceId: string): Promise<IcpProfile[]> {
  return getDb()
    .select()
    .from(icpProfiles)
    .where(eq(icpProfiles.workspaceId, workspaceId))
    .orderBy(desc(icpProfiles.isActive), asc(icpProfiles.name));
}

export async function getIcpProfile(workspaceId: string, id: string): Promise<IcpProfile | null> {
  const [row] = await getDb()
    .select()
    .from(icpProfiles)
    .where(and(eq(icpProfiles.id, id), eq(icpProfiles.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}

/** The profile used for qualification (at most one per workspace, enforced by a partial unique index). */
export async function getActiveIcp(workspaceId: string): Promise<IcpProfile | null> {
  const [row] = await getDb()
    .select()
    .from(icpProfiles)
    .where(and(eq(icpProfiles.workspaceId, workspaceId), eq(icpProfiles.isActive, true)))
    .limit(1);
  return row ?? null;
}

/** Creates a profile. The workspace's first profile is activated automatically. */
export async function createIcpProfile(workspaceId: string, input: IcpCreateInput): Promise<IcpProfile> {
  const id = uuidv7();
  const activate = !(await getActiveIcp(workspaceId));
  await getDb().batch([
    getDb().insert(icpProfiles).values({ ...input, id, workspaceId, isActive: activate }),
    activityInsert({
      workspaceId,
      type: "icp_profile_updated",
      description: `ICP profile "${input.name}" was created${activate ? " and activated" : ""}`,
      metadata: { icpProfileId: id, action: "created", activated: activate },
    }),
  ]);
  return (await getIcpProfile(workspaceId, id))!;
}

export async function updateIcpProfile(workspaceId: string, id: string, patch: IcpUpdateInput): Promise<IcpProfile> {
  const existing = await getIcpProfile(workspaceId, id);
  if (!existing) throw new NotFoundError("ICP profile");
  const min = patch.minEmployees !== undefined ? patch.minEmployees : existing.minEmployees;
  const max = patch.maxEmployees !== undefined ? patch.maxEmployees : existing.maxEmployees;
  if (min != null && max != null && max < min) {
    throw new ValidationError("Maximum employees must be greater than or equal to the minimum", { maxEmployees: "Must be ≥ minimum" });
  }
  await getDb().batch([
    getDb()
      .update(icpProfiles)
      .set(patch)
      .where(and(eq(icpProfiles.id, id), eq(icpProfiles.workspaceId, workspaceId))),
    activityInsert({
      workspaceId,
      type: "icp_profile_updated",
      description: `ICP profile "${patch.name ?? existing.name}" was updated`,
      metadata: { icpProfileId: id, action: "updated", changedFields: Object.keys(patch) },
    }),
  ]);
  return (await getIcpProfile(workspaceId, id))!;
}

/** Activate one profile and deactivate the others, in ONE transaction (the DB allows only one active). */
export async function activateIcpProfile(workspaceId: string, id: string): Promise<IcpProfile> {
  const existing = await getIcpProfile(workspaceId, id);
  if (!existing) throw new NotFoundError("ICP profile");
  if (existing.isActive) return existing;
  const db = getDb();
  await db.batch([
    db
      .update(icpProfiles)
      .set({ isActive: false })
      .where(and(eq(icpProfiles.workspaceId, workspaceId), eq(icpProfiles.isActive, true), ne(icpProfiles.id, id))),
    db
      .update(icpProfiles)
      .set({ isActive: true })
      .where(and(eq(icpProfiles.id, id), eq(icpProfiles.workspaceId, workspaceId))),
    activityInsert({
      workspaceId,
      type: "icp_profile_updated",
      description: `ICP profile "${existing.name}" is now active`,
      metadata: { icpProfileId: id, action: "activated" },
    }),
  ]);
  return (await getIcpProfile(workspaceId, id))!;
}

export async function deactivateIcpProfile(workspaceId: string, id: string): Promise<IcpProfile> {
  const existing = await getIcpProfile(workspaceId, id);
  if (!existing) throw new NotFoundError("ICP profile");
  if (!existing.isActive) return existing;
  await getDb().batch([
    getDb()
      .update(icpProfiles)
      .set({ isActive: false })
      .where(and(eq(icpProfiles.id, id), eq(icpProfiles.workspaceId, workspaceId))),
    activityInsert({
      workspaceId,
      type: "icp_profile_updated",
      description: `ICP profile "${existing.name}" was deactivated`,
      metadata: { icpProfileId: id, action: "deactivated" },
    }),
  ]);
  return (await getIcpProfile(workspaceId, id))!;
}

/** Past qualification results keep their full ICP snapshot; their icp_profile_id becomes NULL. */
export async function deleteIcpProfile(workspaceId: string, id: string): Promise<{ id: string }> {
  const existing = await getIcpProfile(workspaceId, id);
  if (!existing) throw new NotFoundError("ICP profile");
  await getDb().batch([
    activityInsert({
      workspaceId,
      type: "icp_profile_updated",
      description: `ICP profile "${existing.name}" was deleted`,
      metadata: { icpProfileId: id, action: "deleted" },
    }),
    getDb()
      .delete(icpProfiles)
      .where(and(eq(icpProfiles.id, id), eq(icpProfiles.workspaceId, workspaceId))),
  ]);
  return { id };
}
