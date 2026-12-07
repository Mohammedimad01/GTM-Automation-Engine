import { connection, type NextRequest } from "next/server";
import { z } from "zod";

import { authenticateRun, getRunContext } from "@/server/automation/runs";
import { handle, ok, parseId } from "@/server/http";

const partSchema = z.enum(["lead", "icp", "qualification"]);

/** GET /api/automation/runs/:id/context?part=lead|icp|qualification   (Bearer run token) */
export const GET = handle(async (request: NextRequest, ctx: RouteContext<"/api/automation/runs/[id]/context">) => {
  await connection();
  const run = await authenticateRun(request, parseId((await ctx.params).id, "Run"));
  const part = partSchema.parse(request.nextUrl.searchParams.get("part"));
  return ok(await getRunContext(run, part));
});
