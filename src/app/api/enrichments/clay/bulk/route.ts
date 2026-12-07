import { after, type NextRequest } from "next/server";
import { z } from "zod";

import { CLAY_COMPANY_CREDIT_ESTIMATE } from "@/lib/clay";
import { finalizeClayRun, listIncompleteCompanies, startCompanyEnrichment } from "@/server/clay/enrichment";
import { AppError } from "@/server/errors";
import { handle, ok, readJson } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** Vercel function limit (seconds): after() keeps polling Clay for up to 3 minutes to apply results. */
export const maxDuration = 300;

const bodySchema = z
  .object({
    /** Explicit companies (max 100), or omit to enrich up to 100 incomplete companies. */
    companyIds: z.array(z.uuid()).min(1).max(100).optional(),
    /** Must be true: bulk enrichment spends Clay credits. */
    confirm: z.literal(true, { error: "Bulk enrichment spends Clay credits: send confirm: true after showing the estimate" }),
  })
  .strict();

/**
 * POST /api/enrichments/clay/bulk  { confirm: true, companyIds? }
 * Starts ONE Clay run (≤100 companies, fill-empty-only) and returns immediately;
 * results are applied in the background and via GET /api/enrichments/clay/runs/:runId.
 */
export const POST = handle(async (request: NextRequest) => {
  const body = await readJson(request, bodySchema);
  const workspace = await getCurrentWorkspace();
  const ids = body.companyIds ?? (await listIncompleteCompanies(workspace.id)).map((c) => c.id);
  if (!ids.length) throw new AppError(422, "nothing_to_enrich", "No companies with missing data to enrich");
  const start = await startCompanyEnrichment(workspace.id, ids, { source: "bulk" });
  if (start.routineRunId) {
    const runId = start.routineRunId;
    after(async () => {
      // Apply results as soon as Clay finishes (UI polling and page loads also finalize; it's idempotent).
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const result = await finalizeClayRun(workspace.id, runId).catch(() => null);
        if (result?.done) break;
      }
    });
  }
  return ok({ ...start, estimatedCredits: start.started.length * CLAY_COMPANY_CREDIT_ESTIMATE }, { status: start.routineRunId ? 202 : 200 });
});
