import type { NextRequest } from "next/server";
import { z } from "zod";

import { triggerSchema, WORKFLOW_KEY_VALUES } from "@/lib/validation/automation";
import { publicRun, triggerWorkflow } from "@/server/automation/runs";
import { AppError } from "@/server/errors";
import { handle, ok, readJson } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/**
 * POST /api/workflows/:key/trigger  { leadId, channel?, offering? }
 * Header Idempotency-Key (recommended): repeating it never starts a second run.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/workflows/[key]/trigger">) => {
  const key = z.enum(WORKFLOW_KEY_VALUES).safeParse((await ctx.params).key);
  if (!key.success) throw new AppError(404, "not_found", "Workflow not found");
  const body = await readJson(request, triggerSchema);
  const idempotencyKey = request.headers.get("idempotency-key")?.slice(0, 200) || crypto.randomUUID();
  const workspace = await getCurrentWorkspace();
  const { leadId, ...params } = body;
  const result = await triggerWorkflow(workspace.id, key.data, { leadId, idempotencyKey, params });
  return ok({ run: publicRun(result.run), replay: result.replay, n8nResponse: result.n8nResponse }, { status: result.replay ? 200 : 201 });
});
