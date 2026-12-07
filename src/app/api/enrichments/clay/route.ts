import { connection } from "next/server";

import { CLAY_COMPANY_CREDIT_ESTIMATE } from "@/lib/clay";
import { getServerEnv } from "@/lib/env";
import { createClayClient } from "@/server/clay/client";
import { clayUsageSummary, listIncompleteCompanies, refreshOpenEnrichments } from "@/server/clay/enrichment";
import { handle, ok } from "@/server/http";
import { getCurrentWorkspace } from "@/server/workspace";

/** GET /api/enrichments/clay: configuration, live credit balance, usage, history and bulk-enrichment preview. */
export const GET = handle(async () => {
  await connection();
  const env = getServerEnv();
  const workspace = await getCurrentWorkspace();
  const configured = !!env.CLAY_API_KEY;
  let balance: { balance: number; actionExecutionBalance: number | null } | null = null;
  let balanceError: string | null = null;
  if (configured) {
    await refreshOpenEnrichments(workspace.id).catch(() => undefined);
    balance = await createClayClient()
      .creditBalance()
      .catch((e: Error) => ((balanceError = e.message), null));
  }
  const [usage, incomplete] = await Promise.all([clayUsageSummary(workspace.id), listIncompleteCompanies(workspace.id)]);
  return ok({
    configured,
    autoEnrichBeforeQualification: env.CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION,
    balance,
    balanceError,
    estimatedCreditsPerCompany: CLAY_COMPANY_CREDIT_ESTIMATE,
    usage,
    bulkPreview: { count: incomplete.length, estimatedCredits: incomplete.length * CLAY_COMPANY_CREDIT_ESTIMATE, companies: incomplete },
  });
});
