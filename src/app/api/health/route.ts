import { connection, NextResponse } from "next/server";

import { getIntegrationStatus } from "@/lib/env";

/**
 * GET /api/health
 * Liveness check plus which integrations have credentials present.
 * Returns booleans only; secret values are never included.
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
    return NextResponse.json({ status: "ok", time: new Date().toISOString(), integrations });
  } catch (error) {
    return NextResponse.json(
      { status: "error", message: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
