import "server-only";

import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";

import { getServerEnv } from "@/lib/env";

import * as schema from "./schema";

export type Database = NeonHttpDatabase<typeof schema>;

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super("DATABASE_URL is not set. Add your Neon connection string to .env.local.");
    this.name = "DatabaseNotConfiguredError";
  }
}

let db: Database | undefined;

/**
 * Drizzle client over Neon's HTTP driver: each query is one HTTPS request, so
 * there is no connection pool to exhaust on serverless platforms like Vercel.
 * Created lazily so pages that don't touch the DB work without DATABASE_URL.
 */
export function getDb(): Database {
  if (db) return db;
  const url = getServerEnv().DATABASE_URL;
  if (!url) throw new DatabaseNotConfiguredError();
  db = drizzle({ client: neon(url), schema });
  return db;
}

export { schema };
