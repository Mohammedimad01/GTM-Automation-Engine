import { connection, type NextRequest } from "next/server";

import { outreachGenerateSchema } from "@/lib/outreach";
import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId, readJson } from "@/server/http";
import { getLead } from "@/server/leads";
import { generateDraft, listDrafts } from "@/server/outreach";
import { getCurrentWorkspace } from "@/server/workspace";

/** Vercel function limit (seconds): AI draft generation (up to 60 s per attempt). */
export const maxDuration = 120;

/** GET /api/leads/:id/outreach: all drafts for the lead, newest first. */
export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/leads/[id]/outreach">) => {
  await connection();
  const id = parseId((await ctx.params).id, "Lead");
  const workspace = await getCurrentWorkspace();
  if (!(await getLead(workspace.id, id))) throw new NotFoundError("Lead");
  return ok(await listDrafts(workspace.id, { leadId: id }));
});

/**
 * POST /api/leads/:id/outreach  { channel, offering?, tone?, instructions?, provider? }
 * Generates a new draft version (status "draft"). Never sends anything.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/leads/[id]/outreach">) => {
  const id = parseId((await ctx.params).id, "Lead");
  const input = await readJson(request, outreachGenerateSchema);
  const workspace = await getCurrentWorkspace();
  return ok(await generateDraft(workspace.id, id, input, { source: "manual" }), { status: 201 });
});
