import { connection, type NextRequest } from "next/server";

import { companyUpdateSchema } from "@/lib/validation/companies";
import { deleteCompany, getCompany, updateCompany } from "@/server/companies";
import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId, readJson } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/companies/:id (includes leadCount). */
export const GET = handle(async (_request: NextRequest, ctx: RouteContext<"/api/companies/[id]">) => {
  await connection();
  const id = parseId((await ctx.params).id, "Company");
  const workspace = await getCurrentWorkspace();
  const company = await getCompany(workspace.id, id);
  if (!company) throw new NotFoundError("Company");
  return ok(company);
});

/** PATCH /api/companies/:id: partial update. */
export const PATCH = handle(async (request: NextRequest, ctx: RouteContext<"/api/companies/[id]">) => {
  const id = parseId((await ctx.params).id, "Company");
  const patch = await readJson(request, companyUpdateSchema);
  const workspace = await getCurrentWorkspace();
  return ok(await updateCompany(workspace.id, id, patch));
});

/** DELETE /api/companies/:id: leads are kept and unlinked; returns how many. */
export const DELETE = handle(async (_request: NextRequest, ctx: RouteContext<"/api/companies/[id]">) => {
  const id = parseId((await ctx.params).id, "Company");
  const workspace = await getCurrentWorkspace();
  return ok(await deleteCompany(workspace.id, id));
});
