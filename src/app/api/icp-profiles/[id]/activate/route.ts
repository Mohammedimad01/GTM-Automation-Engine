import type { NextRequest } from "next/server";

import { handle, ok, parseId } from "@/server/http";
import { activateIcpProfile } from "@/server/icp";
import { getCurrentWorkspace } from "@/server/workspace";

/** POST /api/icp-profiles/:id/activate: makes this the only active profile (one transaction). */
export const POST = handle(async (_r: NextRequest, ctx: RouteContext<"/api/icp-profiles/[id]/activate">) => {
  const id = parseId((await ctx.params).id, "ICP profile");
  const workspace = await getCurrentWorkspace();
  return ok(await activateIcpProfile(workspace.id, id));
});
