import { handle, ok } from "@/server/http";
import { disconnectHubSpot } from "@/server/hubspot/sync";
import { getCurrentWorkspace } from "@/server/workspace";

/** POST /api/integrations/hubspot/disconnect: stop all syncing for this workspace. Links and history are kept. */
export const POST = handle(async () => {
  const workspace = await getCurrentWorkspace();
  await disconnectHubSpot(workspace.id);
  return ok({ disconnected: true });
});
