import type { NextRequest } from "next/server";
import { z } from "zod";

import { enrichLeadNow } from "@/server/clay/person";
import { handle, ok, parseId, readJson } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** Vercel function limit (seconds): Waits for the Clay person run (up to ~60 s). */
export const maxDuration = 120;

const bodySchema = z
  .object({
    /** Must be true: person enrichment spends Clay credits and its cost has not been measured yet. */
    confirm: z.literal(true, { error: "Person enrichment spends Clay credits: send confirm: true after showing the warning" }),
  })
  .strict();

/**
 * POST /api/leads/:id/enrich  { confirm: true }
 * Optional Clay "Enrich Person" for one lead (LinkedIn URL or email as input). Waits up to ~60 s.
 * Fills only EMPTY job title / LinkedIn URL / city / country; never stores emails or phone numbers.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/leads/[id]/enrich">) => {
  const id = parseId((await ctx.params).id, "Lead");
  await readJson(request, bodySchema);
  const workspace = await getCurrentWorkspace();
  return ok(await enrichLeadNow(workspace.id, id));
});
