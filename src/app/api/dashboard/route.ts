import { connection } from "next/server";

import { getDashboardMetrics } from "@/server/dashboard";
import { handle, ok } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/dashboard: live GTM metrics for the current workspace (no caching, no sample data). */
export const GET = handle(async () => {
  await connection();
  const workspace = await getCurrentWorkspace();
  return ok(await getDashboardMetrics(workspace.id));
});
