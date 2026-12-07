import { connection, type NextRequest } from "next/server";

import { companyCreateSchema, companyListQuerySchema } from "@/lib/validation/companies";
import { createCompany, listCompanies } from "@/server/companies";
import { handle, ok, readJson, searchParamsObject } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/companies?search=&industry=&sort=&page=&pageSize= */
export const GET = handle(async (request: NextRequest) => {
  await connection();
  const query = companyListQuerySchema.parse(searchParamsObject(request.nextUrl.searchParams));
  const workspace = await getCurrentWorkspace();
  const { items, total, page, pageSize } = await listCompanies(workspace.id, query);
  return ok(items, { extra: { pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } } });
});

/** POST /api/companies: create (201). The domain is normalized; duplicates in the workspace → 409. */
export const POST = handle(async (request: NextRequest) => {
  const input = await readJson(request, companyCreateSchema);
  const workspace = await getCurrentWorkspace();
  return ok(await createCompany(workspace.id, input), { status: 201 });
});
