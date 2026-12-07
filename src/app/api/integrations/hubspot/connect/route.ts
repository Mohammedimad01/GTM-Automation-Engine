import { handle, ok } from "@/server/http";
import { connectHubSpot } from "@/server/hubspot/sync";
import { getCurrentWorkspace } from "@/server/workspace";

/**
 * POST /api/integrations/hubspot/connect
 * Validates HUBSPOT_ACCESS_TOKEN against HubSpot (account details + contacts read access) and marks the
 * workspace connected. Read-only on the HubSpot side. Returns 200 { connected, account } or { connected: false, error }.
 */
export const POST = handle(async () => {
  const workspace = await getCurrentWorkspace();
  return ok(await connectHubSpot(workspace.id));
});
