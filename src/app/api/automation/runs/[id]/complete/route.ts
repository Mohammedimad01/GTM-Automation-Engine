import type { NextRequest } from "next/server";

import { completeRunSchema } from "@/lib/validation/automation";
import { authenticateRun, completeRun } from "@/server/automation/runs";
import { handle, ok, parseId, readJson } from "@/server/http";

/** POST /api/automation/runs/:id/complete   (Bearer run token). Success or failure report; idempotent. */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/automation/runs/[id]/complete">) => {
  const run = await authenticateRun(request, parseId((await ctx.params).id, "Run"));
  const report = await readJson(request, completeRunSchema);
  const done = await completeRun(run, report);
  return ok({ runId: done.id, status: done.status, durationMs: done.durationMs });
});
