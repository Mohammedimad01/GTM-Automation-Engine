import { connection, type NextRequest } from "next/server";
import { z } from "zod";

import { DRAFT_STATUSES } from "@/lib/outreach";
import { handle, ok } from "@/server/http";
import { listDrafts } from "@/server/outreach";
import { getCurrentWorkspace } from "@/server/workspace";

const querySchema = z.object({ status: z.enum(DRAFT_STATUSES).optional().catch(undefined) });

/** GET /api/outreach?status=draft: drafts across the workspace (e.g. the approval queue). */
export const GET = handle(async (request: NextRequest) => {
  await connection();
  const { status } = querySchema.parse({ status: request.nextUrl.searchParams.get("status") ?? undefined });
  const workspace = await getCurrentWorkspace();
  return ok(await listDrafts(workspace.id, { statuses: status ? [status] : undefined }));
});
