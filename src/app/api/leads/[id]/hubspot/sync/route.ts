import type { NextRequest } from "next/server";
import { z } from "zod";

import { handle, ok, parseId, readJson } from "@/server/http";
import { syncLeadToHubSpot } from "@/server/hubspot/sync";
import { getCurrentWorkspace } from "@/server/workspace";

/** Vercel function limit (seconds): HubSpot call with retries on 429/5xx. */
export const maxDuration = 60;

const bodySchema = z
  .object({
    /** Must be true: a person approved sending this lead to the CRM. Nothing is synced automatically. */
    confirm: z.literal(true, { error: "Syncing to HubSpot needs explicit approval: send confirm: true from the confirmation dialog" }),
  })
  .strict();

/**
 * POST /api/leads/:id/hubspot/sync  { confirm: true }
 * Creates or updates the lead's HubSpot contact (matched by email; never duplicated). Also used to retry a failed sync.
 * Never sends emails.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/leads/[id]/hubspot/sync">) => {
  const id = parseId((await ctx.params).id, "Lead");
  await readJson(request, bodySchema);
  const workspace = await getCurrentWorkspace();
  return ok(await syncLeadToHubSpot(workspace.id, id));
});
