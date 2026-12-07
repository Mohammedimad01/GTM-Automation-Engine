import type { NextRequest } from "next/server";
import { z } from "zod";

import { enrichCompanyNow } from "@/server/clay/enrichment";
import { getCompany } from "@/server/companies";
import { handle, ok, parseId, readOptionalJson } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** Vercel function limit (seconds): Waits for the Clay run (up to ~60 s). */
export const maxDuration = 120;

const bodySchema = z.object({ overwrite: z.boolean().optional().default(false) }).strict();

/**
 * POST /api/companies/:id/enrich  { overwrite?: false }
 * Runs Clay "Enrich Company" (≈0.5 credits) and waits for the result (up to ~60 s).
 * Default: only EMPTY fields are filled. Concurrent requests for the same company share one run.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/companies/[id]/enrich">) => {
  const id = parseId((await ctx.params).id, "Company");
  const { overwrite } = await readOptionalJson(request, bodySchema);
  const workspace = await getCurrentWorkspace();
  const outcome = await enrichCompanyNow(workspace.id, id, { overwrite, source: "manual" });
  return ok({ ...outcome, company: await getCompany(workspace.id, id) });
});
