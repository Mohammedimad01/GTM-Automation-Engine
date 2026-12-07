import { eq, inArray } from "drizzle-orm";

import { getDb } from "@/db";
import { users, workspaces } from "@/db/schema";

/**
 * Throwaway workspaces for integration tests. Deleting a workspace cascades to
 * all of its companies, leads, activities, etc., so cleanup is one statement.
 */
export async function createTestWorkspaces(count: number) {
  const db = getDb();
  const tag = `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const [owner] = await db.insert(users).values({ email: `${tag}@example.test`, name: "Test owner" }).returning({ id: users.id });
  const created = await db
    .insert(workspaces)
    .values(Array.from({ length: count }, (_, i) => ({ name: `${tag}-${i}`, slug: `${tag}-${i}`, ownerId: owner.id })))
    .returning({ id: workspaces.id });

  return {
    ids: created.map((w) => w.id),
    async cleanup() {
      await db.delete(workspaces).where(inArray(workspaces.id, created.map((w) => w.id)));
      await db.delete(users).where(eq(users.id, owner.id));
    },
  };
}

/** Run a promise and return the thrown error (or fail the test if it didn't throw). */
export async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the operation to throw");
}
