import "server-only";

import { and, desc, eq, type SQL } from "drizzle-orm";

import { getDb } from "@/db";
import { activities, companies, leads } from "@/db/schema";

export type ActivityType = (typeof activities.$inferInsert)["type"];

export type ActivityItem = {
  id: string;
  type: ActivityType;
  description: string;
  createdAt: Date;
  lead: { id: string; name: string } | null;
  company: { id: string; name: string } | null;
};

/** Build (don't run) an activity insert, so it can join a db.batch() with the change it describes. */
export function activityInsert(values: typeof activities.$inferInsert) {
  return getDb().insert(activities).values(values);
}

export async function listActivities(
  workspaceId: string,
  options: { leadId?: string; companyId?: string; limit?: number } = {},
): Promise<ActivityItem[]> {
  const conditions: SQL[] = [eq(activities.workspaceId, workspaceId)];
  if (options.leadId) conditions.push(eq(activities.leadId, options.leadId));
  if (options.companyId) conditions.push(eq(activities.companyId, options.companyId));

  const rows = await getDb()
    .select({
      id: activities.id,
      type: activities.type,
      description: activities.description,
      createdAt: activities.createdAt,
      leadId: leads.id,
      leadFirst: leads.firstName,
      leadLast: leads.lastName,
      leadEmail: leads.email,
      companyId: companies.id,
      companyName: companies.name,
    })
    .from(activities)
    // Join conditions repeat the workspace filter: defense in depth against cross-workspace links.
    .leftJoin(leads, and(eq(leads.id, activities.leadId), eq(leads.workspaceId, workspaceId)))
    .leftJoin(companies, and(eq(companies.id, activities.companyId), eq(companies.workspaceId, workspaceId)))
    .where(and(...conditions))
    .orderBy(desc(activities.createdAt), desc(activities.id))
    .limit(Math.min(options.limit ?? 10, 100));

  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    description: r.description,
    createdAt: r.createdAt,
    lead: r.leadId
      ? { id: r.leadId, name: [r.leadFirst, r.leadLast].filter(Boolean).join(" ") || r.leadEmail || "Unnamed lead" }
      : null,
    company: r.companyId && r.companyName ? { id: r.companyId, name: r.companyName } : null,
  }));
}
