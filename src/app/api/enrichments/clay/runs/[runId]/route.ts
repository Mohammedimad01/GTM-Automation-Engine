import { connection, type NextRequest } from "next/server";
import { z } from "zod";

import { finalizeClayRun } from "@/server/clay/enrichment";
import { AppError } from "@/server/errors";
import { handle, ok } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/enrichments/clay/runs/:runId: progress of a bulk run (applies results when complete; idempotent). */
export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/enrichments/clay/runs/[runId]">) => {
  await connection();
  const runId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).safeParse((await ctx.params).runId);
  if (!runId.success) throw new AppError(404, "not_found", "Run not found");
  const workspace = await getCurrentWorkspace();
  return ok(await finalizeClayRun(workspace.id, runId.data));
});
