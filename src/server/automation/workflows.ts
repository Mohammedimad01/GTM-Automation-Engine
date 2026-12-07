import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "@/db";
import { workflows } from "@/db/schema";

export const WORKFLOW_KEYS = ["lead_qualification", "outreach_generation"] as const;
export type WorkflowKey = (typeof WORKFLOW_KEYS)[number];

/** The two n8n workflows this app knows (importable JSON in /n8n). */
export const WORKFLOW_DEFINITIONS: Record<WorkflowKey, { name: string; description: string; webhookPath: string; file: string }> = {
  lead_qualification: {
    name: "Automated lead qualification",
    description: "New or submitted lead → validate → retrieve lead and active ICP → AI qualification → validate result → save, update status, log activity → return result.",
    webhookPath: "gtm-lead-qualification",
    file: "n8n/lead-qualification.workflow.json",
  },
  outreach_generation: {
    name: "Personalized outreach generation",
    description: "Qualified lead → retrieve prospect and qualification → AI personalization → save draft → notify app → await human approval (never sends).",
    webhookPath: "gtm-outreach-generation",
    file: "n8n/outreach-generation.workflow.json",
  },
};

export type WorkflowRow = typeof workflows.$inferSelect;

/** Make sure both workflow rows exist for the workspace (idempotent; unique on workspace_id + key). */
export async function ensureWorkflows(workspaceId: string): Promise<WorkflowRow[]> {
  const db = getDb();
  await db
    .insert(workflows)
    .values(
      Object.entries(WORKFLOW_DEFINITIONS).map(([key, d]) => ({
        workspaceId,
        key,
        name: d.name,
        description: d.description,
        webhookPath: d.webhookPath,
      })),
    )
    .onConflictDoNothing({ target: [workflows.workspaceId, workflows.key] });
  return db.select().from(workflows).where(eq(workflows.workspaceId, workspaceId)).orderBy(asc(workflows.key));
}

export async function getWorkflow(workspaceId: string, key: WorkflowKey): Promise<WorkflowRow> {
  await ensureWorkflows(workspaceId);
  const [row] = await getDb()
    .select()
    .from(workflows)
    .where(and(eq(workflows.workspaceId, workspaceId), eq(workflows.key, key)))
    .limit(1);
  return row;
}
