import { connection } from "next/server";

import { automationConfig, listRuns } from "@/server/automation/runs";
import { ensureWorkflows, WORKFLOW_DEFINITIONS, type WorkflowKey } from "@/server/automation/workflows";
import { handle, ok } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/workflows: workflows with their last run, plus whether n8n is configured. */
export const GET = handle(async () => {
  await connection();
  const workspace = await getCurrentWorkspace();
  const [rows, runs] = await Promise.all([ensureWorkflows(workspace.id), listRuns(workspace.id, { limit: 200 })]);
  const config = automationConfig();
  return ok(
    rows.map((w) => ({
      key: w.key,
      name: w.name,
      description: w.description,
      isActive: w.isActive,
      webhookPath: w.webhookPath,
      file: WORKFLOW_DEFINITIONS[w.key as WorkflowKey]?.file,
      lastRun: runs.find((r) => r.workflowKey === w.key) ?? null,
    })),
    { extra: { n8n: { configured: config.configured, missing: config.configured ? [] : config.missing } } },
  );
});
