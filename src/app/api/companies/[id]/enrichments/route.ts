import { connection, type NextRequest } from "next/server";

import { isOwner } from "@/server/auth";
import { listCompanyEnrichments, refreshOpenEnrichments } from "@/server/clay/enrichment";
import { getCompany } from "@/server/companies";
import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/companies/:id/enrichments: enrichment history (finalizes runs that completed in the background). */
export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/companies/[id]/enrichments">) => {
  await connection();
  const id = parseId((await ctx.params).id, "Company");
  const workspace = await getCurrentWorkspace();
  if (!(await getCompany(workspace.id, id))) throw new NotFoundError("Company");
  if (await isOwner()) await refreshOpenEnrichments(workspace.id).catch(() => undefined); // calls Clay: owner only
  return ok(await listCompanyEnrichments(workspace.id, id, 50));
});
