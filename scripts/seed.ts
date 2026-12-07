/**
 * Creates the minimum records the app needs to run: one owner user and the
 * "Default" workspace. Idempotent: safe to run repeatedly.
 * Seeds NO leads, companies or metrics; those come from real usage (Phase 3).
 *
 * Usage: npm run db:seed   (optional: SEED_OWNER_EMAIL, SEED_OWNER_NAME)
 */
import { loadEnvConfig } from "@next/env";
import { neon } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";

import { DEFAULT_WORKSPACE_SLUG } from "../src/db/constants";
import { users, workspaces } from "../src/db/schema";

import { confirmTargetBranch } from "./target-branch";

loadEnvConfig(process.cwd());

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (.env.local).");
  await confirmTargetBranch(url, "db:seed");
  const db = drizzle({ client: neon(url) });

  const email = process.env.SEED_OWNER_EMAIL ?? "owner@example.com";
  const name = process.env.SEED_OWNER_NAME ?? "Workspace Owner";

  // Find-or-create (the unique index is on lower(email), which ON CONFLICT can't target from Drizzle).
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = lower(${email})`)
    .limit(1);
  const [owner] = existing
    ? [existing]
    : await db.insert(users).values({ email, name }).returning({ id: users.id });

  const [workspace] = await db
    .insert(workspaces)
    .values({ name: "Default", slug: DEFAULT_WORKSPACE_SLUG, ownerId: owner.id })
    .onConflictDoUpdate({ target: workspaces.slug, set: { ownerId: owner.id } })
    .returning({ id: workspaces.id });

  console.log(`Seeded owner ${owner.id} and workspace "${DEFAULT_WORKSPACE_SLUG}" (${workspace.id}).`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("Seed failed:", message.replace(/postgres(ql)?:\/\/\S+/g, "[redacted]"));
  process.exit(1);
});
