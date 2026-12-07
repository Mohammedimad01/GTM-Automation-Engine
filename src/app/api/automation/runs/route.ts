import type { NextRequest } from "next/server";

import { startRunSchema } from "@/lib/validation/automation";
import { requireSharedSecret } from "@/server/automation/auth";
import { claimRun, createRun } from "@/server/automation/runs";
import { handle, ok, readJson } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/**
 * POST /api/automation/runs   (n8n → app, Authorization: Bearer N8N_WEBHOOK_SECRET)
 * Start a run and receive a per-run token for the following steps.
 *  - { runId, ... }          app-started run: n8n claims it (only once).
 *  - { idempotencyKey, ... } n8n-started run: same key → same run.
 * Duplicates return { replay: true } WITHOUT a token, and the workflow must stop.
 */
export const POST = handle(async (request: NextRequest) => {
  requireSharedSecret(request);
  const body = await readJson(request, startRunSchema);
  const result = body.runId
    ? await claimRun(body.runId, { workflowKey: body.workflow, leadId: body.leadId, n8nExecutionId: body.n8nExecutionId })
    : await createRun((await getCurrentWorkspace()).id, {
        workflowKey: body.workflow,
        leadId: body.leadId,
        idempotencyKey: body.idempotencyKey!,
        trigger: "n8n",
        params: body.params,
        issueToken: true,
        n8nExecutionId: body.n8nExecutionId,
      });
  return ok(
    { runId: result.run.id, runToken: result.token, replay: result.replay, status: result.run.status, params: result.run.input.params },
    { status: result.replay ? 200 : 201 },
  );
});
