import { connection, type NextRequest } from "next/server";

import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId } from "@/server/http";
import { getLead } from "@/server/leads";
import { listQualifications } from "@/server/qualification";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/leads/:id/qualifications: full qualification history, newest first. */
export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/leads/[id]/qualifications">) => {
  await connection();
  const id = parseId((await ctx.params).id, "Lead");
  const workspace = await getCurrentWorkspace();
  if (!(await getLead(workspace.id, id))) throw new NotFoundError("Lead");
  return ok(await listQualifications(workspace.id, id, 100));
});
