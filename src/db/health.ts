import "server-only";

import { sql } from "drizzle-orm";

import { getServerEnv } from "@/lib/env";
import { redactSecrets } from "@/lib/redact";

import { getDb } from "./index";

export type DatabaseHealth =
  | { status: "not_configured" }
  | {
      status: "connected";
      latencyMs: number;
      database: string;
      serverVersion: string;
      tableCount: number;
      appliedMigrations: number;
    }
  | { status: "error"; message: string };

type HealthRow = {
  database: string;
  server_version: string;
  table_count: number;
  applied_migrations: number | null;
};

/** Runs one real round-trip query against the database and reports what it found. */
export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  let configured: boolean;
  try {
    configured = !!getServerEnv().DATABASE_URL;
  } catch (error) {
    // Invalid env must not crash the Settings page; report it like any other DB problem.
    return { status: "error", message: redactSecrets(error instanceof Error ? error.message : "Invalid environment") };
  }
  if (!configured) return { status: "not_configured" };

  const started = performance.now();
  try {
    const result = await getDb().execute<HealthRow>(sql`
      select
        current_database() as database,
        current_setting('server_version') as server_version,
        (select count(*)::int from information_schema.tables
          where table_schema = 'public' and table_type = 'BASE TABLE') as table_count,
        case when to_regclass('drizzle.__drizzle_migrations') is null then 0
          else (select count(*)::int from drizzle.__drizzle_migrations) end as applied_migrations
    `);
    const row = result.rows[0];
    return {
      status: "connected",
      latencyMs: Math.round(performance.now() - started),
      database: row.database,
      serverVersion: row.server_version,
      tableCount: row.table_count,
      appliedMigrations: row.applied_migrations ?? 0,
    };
  } catch (error) {
    // Drizzle wraps driver errors as "Failed query: <sql>"; the useful reason is in `cause`.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    const message = cause instanceof Error ? cause.message : "Unknown database error";
    return { status: "error", message: redactSecrets(message) };
  }
}
