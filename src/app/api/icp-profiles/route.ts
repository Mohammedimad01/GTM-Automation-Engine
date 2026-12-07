import { connection, type NextRequest } from "next/server";

import { icpCreateSchema } from "@/lib/validation/icp";
import { handle, ok, readJson } from "@/server/http";
import { createIcpProfile, listIcpProfiles } from "@/server/icp";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/icp-profiles: all profiles, active first. */
export const GET = handle(async () => {
  await connection();
  const workspace = await getCurrentWorkspace();
  return ok(await listIcpProfiles(workspace.id));
});

/** POST /api/icp-profiles: create (201). The workspace's first profile becomes active. */
export const POST = handle(async (request: NextRequest) => {
  const input = await readJson(request, icpCreateSchema);
  const workspace = await getCurrentWorkspace();
  return ok(await createIcpProfile(workspace.id, input), { status: 201 });
});
