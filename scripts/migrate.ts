/**
 * Applies pending Drizzle migrations from ./drizzle.
 * Usage: npm run db:migrate
 *
 * Why not drizzle's built-in neon-http migrator? It runs statements one by one
 * with no transaction, so a failure halfway leaves a half-migrated database.
 * Here all pending migrations run in ONE Neon HTTP transaction: they either all
 * apply or none do. Bookkeeping uses Drizzle's own table
 * (drizzle.__drizzle_migrations, same hash + timestamp), so drizzle-kit and
 * Drizzle's standard migrators stay fully compatible.
 */
import { loadEnvConfig } from "@next/env";
import { neon } from "@neondatabase/serverless";
import { readMigrationFiles } from "drizzle-orm/migrator";

import { confirmTargetBranch } from "./target-branch";

loadEnvConfig(process.cwd());

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (.env.local).");
  await confirmTargetBranch(url, "db:migrate");
  const sql = neon(url);

  await sql`CREATE SCHEMA IF NOT EXISTS drizzle`;
  await sql`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
    id SERIAL PRIMARY KEY,
    hash text NOT NULL,
    created_at bigint
  )`;

  const [last] = await sql`
    SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1`;
  const lastApplied = last ? Number(last.created_at) : -1;

  const migrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
  const pending = migrations.filter((m) => m.folderMillis > lastApplied);

  if (pending.length === 0) {
    console.log(`Database is up to date (${migrations.length} migrations applied).`);
    return;
  }

  const started = Date.now();
  await sql.transaction((tx) =>
    pending.flatMap((m) => [
      ...m.sql.filter((stmt) => stmt.trim()).map((stmt) => tx.query(stmt)),
      tx`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES (${m.hash}, ${m.folderMillis})`,
    ]),
  );
  console.log(`Applied ${pending.length} migration(s) in ${Date.now() - started} ms.`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("Migration failed (nothing was applied):", message.replace(/postgres(ql)?:\/\/\S+/g, "[redacted]"));
  process.exit(1);
});
