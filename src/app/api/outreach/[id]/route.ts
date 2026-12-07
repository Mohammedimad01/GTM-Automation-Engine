import { connection, type NextRequest } from "next/server";

import { draftUpdateSchema } from "@/lib/outreach";
import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId, readJson } from "@/server/http";
import { getDraft, updateDraft } from "@/server/outreach";
import { getCurrentWorkspace } from "@/server/workspace";

export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/outreach/[id]">) => {
  await connection();
  const id = parseId((await ctx.params).id, "Draft");
  const workspace = await getCurrentWorkspace();
  const draft = await getDraft(workspace.id, id);
  if (!draft) throw new NotFoundError("Draft");
  return ok(draft);
});

/** PATCH /api/outreach/:id { subject?, body? }. Editing an approved draft resets it to "draft". */
export const PATCH = handle(async (request: NextRequest, ctx: RouteContext<"/api/outreach/[id]">) => {
  const id = parseId((await ctx.params).id, "Draft");
  const patch = await readJson(request, draftUpdateSchema);
  const workspace = await getCurrentWorkspace();
  return ok(await updateDraft(workspace.id, id, patch));
});
