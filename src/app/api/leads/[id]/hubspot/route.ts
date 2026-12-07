import type { NextRequest } from "next/server";

import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId } from "@/server/http";
import { getLeadHubSpotSync } from "@/server/hubspot/sync";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/leads/:id/hubspot: sync state, HubSpot contact id/link, last sync time and the last 10 attempts. */
export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/leads/[id]/hubspot">) => {
  const id = parseId((await ctx.params).id, "Lead");
  const workspace = await getCurrentWorkspace();
  const sync = await getLeadHubSpotSync(workspace.id, id);
  if (!sync) throw new NotFoundError("Lead");
  return ok(sync);
});
