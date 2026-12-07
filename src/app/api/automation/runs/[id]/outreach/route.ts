import type { NextRequest } from "next/server";

import { outreachGenerateSchema } from "@/lib/outreach";
import { outreachStepSchema } from "@/lib/validation/automation";
import { authenticateRun, runOutreachStep } from "@/server/automation/runs";
import { handle, ok, parseId, readOptionalJson } from "@/server/http";

/** Vercel function limit (seconds): n8n step: AI draft generation (up to 60 s). */
export const maxDuration = 120;

/**
 * POST /api/automation/runs/:id/outreach   (Bearer run token)
 * AI personalization → save draft with status "draft" (awaiting human approval). Never sends.
 * Body overrides the run's params; at most once per run.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/automation/runs/[id]/outreach">) => {
  const run = await authenticateRun(request, parseId((await ctx.params).id, "Run"));
  const body = await readOptionalJson(request, outreachStepSchema);
  const input = outreachGenerateSchema.parse({ channel: "email", ...run.input.params, ...body });
  return ok(await runOutreachStep(run, input));
});
