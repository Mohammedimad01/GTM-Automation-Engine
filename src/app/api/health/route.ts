import { connection, NextResponse } from "next/server";

import { checkDatabaseHealth } from "@/db/health";
import { getIntegrationStatus } from "@/lib/env";
import { isOwner } from "@/server/auth";
import { redactSecrets } from "@/lib/redact";

/**
 * GET /api/health
 * Liveness check: runs a real query against the database. Public callers (uptime monitors)
 * get only the status; the signed-in owner also sees database details and which integrations
 * have credentials present. Never includes secret values.
 *
 * 200 → healthy (or DB not configured yet), 503 → DB configured but failing,
 * 500 → invalid environment configuration.
 */
export async function GET() {
  // Evaluate per request so the response reflects the current environment.
  await connection();

  try {
    const integrations = getIntegrationStatus().map(({ key, configured, phase }) => ({
      key,
      configured,
      phase,
    }));
    const database = await checkDatabaseHealth();
    const healthy = database.status !== "error";
    const body = (await isOwner())
      ? { status: healthy ? "ok" : "degraded", time: new Date().toISOString(), database, integrations }
      : { status: healthy ? "ok" : "degraded", time: new Date().toISOString(), database: { status: database.status } };

    return NextResponse.json(body, { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`[health] ${redactSecrets(message)}`);
    return NextResponse.json({ status: "error", message: "Health check failed: invalid server configuration (see server logs)" }, { status: 500 });
  }
}
