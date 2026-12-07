import type { NextRequest } from "next/server";

import { handle, ok, parseId } from "@/server/http";
import { deactivateIcpProfile } from "@/server/icp";
import { getCurrentWorkspace } from "@/server/workspace";

/** POST /api/icp-profiles/:id/deactivate: qualification is unavailable until a profile is active. */
export const POST = handle(async (_r: NextRequest, ctx: RouteContext<"/api/icp-profiles/[id]/deactivate">) => {
  const id = parseId((await ctx.params).id, "ICP profile");
  const workspace = await getCurrentWorkspace();
  return ok(await deactivateIcpProfile(workspace.id, id));
});
