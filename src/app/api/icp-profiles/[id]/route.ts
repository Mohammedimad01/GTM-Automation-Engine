import { connection, type NextRequest } from "next/server";

import { icpUpdateSchema } from "@/lib/validation/icp";
import { NotFoundError } from "@/server/errors";
import { handle, ok, parseId, readJson } from "@/server/http";
import { deleteIcpProfile, getIcpProfile, updateIcpProfile } from "@/server/icp";
import { getCurrentWorkspace } from "@/server/workspace";

export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/icp-profiles/[id]">) => {
  await connection();
  const id = parseId((await ctx.params).id, "ICP profile");
  const workspace = await getCurrentWorkspace();
  const profile = await getIcpProfile(workspace.id, id);
  if (!profile) throw new NotFoundError("ICP profile");
  return ok(profile);
});

export const PATCH = handle(async (request: NextRequest, ctx: RouteContext<"/api/icp-profiles/[id]">) => {
  const id = parseId((await ctx.params).id, "ICP profile");
  const patch = await readJson(request, icpUpdateSchema);
  const workspace = await getCurrentWorkspace();
  return ok(await updateIcpProfile(workspace.id, id, patch));
});

/** Past qualifications keep their ICP snapshot. */
export const DELETE = handle(async (_r: NextRequest, ctx: RouteContext<"/api/icp-profiles/[id]">) => {
  const id = parseId((await ctx.params).id, "ICP profile");
  const workspace = await getCurrentWorkspace();
  return ok(await deleteIcpProfile(workspace.id, id));
});
