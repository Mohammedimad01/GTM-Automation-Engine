import { connection } from "next/server";

import { HUBSPOT_API_VERSION, HUBSPOT_REQUIRED_SCOPES } from "@/lib/hubspot";
import { handle, ok } from "@/server/http";
import { hubspotStatus, listHubSpotSyncHistory } from "@/server/hubspot/sync";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/integrations/hubspot: connection status, portal, stats and recent sync history (no HubSpot call; never the token). */
export const GET = handle(async () => {
  await connection();
  const workspace = await getCurrentWorkspace();
  const [status, history] = await Promise.all([hubspotStatus(workspace.id), listHubSpotSyncHistory(workspace.id, 20)]);
  return ok({ ...status, apiVersion: HUBSPOT_API_VERSION, requiredScopes: HUBSPOT_REQUIRED_SCOPES, history });
});
