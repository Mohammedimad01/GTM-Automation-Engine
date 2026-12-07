import { connection, type NextRequest } from "next/server";
import { z } from "zod";

import { WORKFLOW_KEY_VALUES } from "@/lib/validation/automation";
import { listRuns, publicRun } from "@/server/automation/runs";
import { handle, ok } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

const querySchema = z.object({
  workflow: z.enum(WORKFLOW_KEY_VALUES).optional().catch(undefined),
  status: z.enum(["pending", "running", "succeeded", "failed"]).optional().catch(undefined),
  leadId: z.uuid().optional().catch(undefined),
});

/** GET /api/workflow-runs?workflow=&status=&leadId=: execution history (tokens are never returned). */
export const GET = handle(async (request: NextRequest) => {
  await connection();
  const q = querySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
  const workspace = await getCurrentWorkspace();
  const runs = await listRuns(workspace.id, { workflowKey: q.workflow, status: q.status, leadId: q.leadId, limit: 100 });
  return ok(runs.map(publicRun));
});
