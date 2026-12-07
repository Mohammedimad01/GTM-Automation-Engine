import { connection, type NextRequest } from "next/server";

import { leadCreateSchema, leadListQuerySchema } from "@/lib/validation/leads";
import { handle, ok, readJson, searchParamsObject } from "@/server/http";
import { createLead, listLeads } from "@/server/leads";
import { getCurrentWorkspace } from "@/server/workspace";

/**
 * GET /api/leads?search=&status=&score=&companyId=&sort=&page=&pageSize=
 * Lists leads in the current workspace.
 */
export const GET = handle(async (request: NextRequest) => {
  await connection();
  const query = leadListQuerySchema.parse(searchParamsObject(request.nextUrl.searchParams));
  const workspace = await getCurrentWorkspace();
  const { items, total, page, pageSize } = await listLeads(workspace.id, query);
  return ok(items, { extra: { pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } } });
});

/** POST /api/leads: create a lead (201). */
export const POST = handle(async (request: NextRequest) => {
  const input = await readJson(request, leadCreateSchema);
  const workspace = await getCurrentWorkspace();
  const lead = await createLead(workspace.id, input);
  return ok(lead, { status: 201 });
});
