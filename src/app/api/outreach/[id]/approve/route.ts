import type { NextRequest } from "next/server";

import { handle, ok, parseId } from "@/server/http";
import { approveDraft } from "@/server/outreach";
import { getCurrentWorkspace } from "@/server/workspace";

/** POST /api/outreach/:id/approve: human approval (records approver + time). Does NOT send. */
export const POST = handle(async (_r: NextRequest, ctx: RouteContext<"/api/outreach/[id]/approve">) => {
  const id = parseId((await ctx.params).id, "Draft");
  const workspace = await getCurrentWorkspace();
  return ok(await approveDraft(workspace.id, id, workspace.ownerId));
});
