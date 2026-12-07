import { connection, type NextRequest } from "next/server";

import { getRun, publicRun } from "@/server/automation/runs";
import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/workflow-runs/:id: one run (the UI polls this while a run is in progress). */
export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/workflow-runs/[id]">) => {
  await connection();
  const id = parseId((await ctx.params).id, "Run");
  const workspace = await getCurrentWorkspace();
  const run = await getRun(workspace.id, id);
  if (!run) throw new NotFoundError("Run");
  return ok(publicRun(run));
});
