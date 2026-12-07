import type { NextRequest } from "next/server";

import { handle, ok, parseId } from "@/server/http";
import { rejectDraft } from "@/server/outreach";
import { getCurrentWorkspace } from "@/server/workspace";

/** POST /api/outreach/:id/reject */
export const POST = handle(async (_r: NextRequest, ctx: RouteContext<"/api/outreach/[id]/reject">) => {
  const id = parseId((await ctx.params).id, "Draft");
  const workspace = await getCurrentWorkspace();
  return ok(await rejectDraft(workspace.id, id, workspace.ownerId));
});
