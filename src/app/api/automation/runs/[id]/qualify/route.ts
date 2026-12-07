import type { NextRequest } from "next/server";

import { authenticateRun, runQualifyStep } from "@/server/automation/runs";
import { handle, ok, parseId } from "@/server/http";

/** Vercel function limit (seconds): n8n step: AI qualification (up to 60 s) plus optional Clay enrichment. */
export const maxDuration = 120;

/**
 * POST /api/automation/runs/:id/qualify   (Bearer run token)
 * AI qualification → validate → save result → update lead status → log activity (one transaction).
 * Runs at most once per run: retries/duplicates return the stored result with replay=true.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/automation/runs/[id]/qualify">) => {
  const run = await authenticateRun(request, parseId((await ctx.params).id, "Run"));
  return ok(await runQualifyStep(run));
});
