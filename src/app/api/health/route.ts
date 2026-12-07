import { connection, NextResponse } from "next/server";

import { checkDatabaseHealth } from "@/db/health";
import { getIntegrationStatus } from "@/lib/env";
import { redactSecrets } from "@/lib/redact";

/**
 * GET /api/health
 * Liveness check: runs a real query against the database and reports which
 * integrations have credentials present. Never includes secret values.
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

    return NextResponse.json(
      { status: healthy ? "ok" : "degraded", time: new Date().toISOString(), database, integrations },
      { status: healthy ? 200 : 503 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ status: "error", message: redactSecrets(message) }, { status: 500 });
  }
}
