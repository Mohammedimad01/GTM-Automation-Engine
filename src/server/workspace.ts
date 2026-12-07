import "server-only";

import { eq } from "drizzle-orm";
import { cache } from "react";

import { getDb } from "@/db";
import { DEFAULT_WORKSPACE_SLUG } from "@/db/constants";
import { workspaces } from "@/db/schema";

import { WorkspaceNotConfiguredError } from "./errors";

export type Workspace = { id: string; name: string; slug: string; ownerId: string };

/**
 * The workspace the current request acts on. Every data function takes its id,
 * so every query is scoped to one workspace.
 *
 * Until authentication exists, this is the seeded "default" workspace. When
 * auth arrives, only this function changes (resolve from the session), and
 * every caller is already workspace-scoped.
 */
export const getCurrentWorkspace = cache(async (): Promise<Workspace> => {
  const [workspace] = await getDb()
    .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug, ownerId: workspaces.ownerId })
    .from(workspaces)
    .where(eq(workspaces.slug, DEFAULT_WORKSPACE_SLUG))
    .limit(1);
  if (!workspace) throw new WorkspaceNotConfiguredError();
  return workspace;
});
