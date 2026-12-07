import type { NextRequest } from "next/server";
import { z } from "zod";

import { AI_PROVIDERS } from "@/lib/env";
import { handle, ok, parseId, readOptionalJson } from "@/server/http";
import { qualifyLead } from "@/server/qualification";
import { getCurrentWorkspace } from "@/server/workspace";

/** Vercel function limit (seconds): AI call (up to 60 s) plus optional Clay enrichment first (up to 45 s). */
export const maxDuration = 120;

const bodySchema = z
  .object({
    provider: z.enum(AI_PROVIDERS).optional(),
    /** Enrich the company with Clay first if ICP-relevant data is missing (may spend ≈0.5 credit). Defaults to the server setting. */
    enrich: z.boolean().optional(),
  })
  .strict();

/**
 * POST /api/leads/:id/qualify  { provider?: "openai" | "gemini", enrich?: boolean }
 * Scores the lead against the active ICP with AI and appends to its history (201).
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/leads/[id]/qualify">) => {
  const id = parseId((await ctx.params).id, "Lead");
  const body = await readOptionalJson(request, bodySchema);
  const workspace = await getCurrentWorkspace();
  const outcome = await qualifyLead(workspace.id, id, {
    preferredProvider: body.provider,
    enrich: body.enrich,
    source: "manual",
  });
  return ok(outcome, { status: 201 });
});
