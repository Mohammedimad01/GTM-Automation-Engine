import { connection, type NextRequest } from "next/server";

import { leadUpdateSchema } from "@/lib/validation/leads";
import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId, readJson } from "@/server/http";
import { deleteLead, getLead, updateLead } from "@/server/leads";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/leads/:id. A lead in another workspace is reported as 404, never 403 (no existence leak). */
export const GET = handle(async (_request: NextRequest, ctx: RouteContext<"/api/leads/[id]">) => {
  await connection();
  const id = parseId((await ctx.params).id, "Lead");
  const workspace = await getCurrentWorkspace();
  const lead = await getLead(workspace.id, id);
  if (!lead) throw new NotFoundError("Lead");
  return ok(lead);
});

/** PATCH /api/leads/:id: partial update; "" or null clears a field. */
export const PATCH = handle(async (request: NextRequest, ctx: RouteContext<"/api/leads/[id]">) => {
  const id = parseId((await ctx.params).id, "Lead");
  const patch = await readJson(request, leadUpdateSchema);
  const workspace = await getCurrentWorkspace();
  return ok(await updateLead(workspace.id, id, patch));
});

/** DELETE /api/leads/:id: also removes its qualification results and drafts (DB cascade); activity history is kept. */
export const DELETE = handle(async (_request: NextRequest, ctx: RouteContext<"/api/leads/[id]">) => {
  const id = parseId((await ctx.params).id, "Lead");
  const workspace = await getCurrentWorkspace();
  return ok(await deleteLead(workspace.id, id));
});
