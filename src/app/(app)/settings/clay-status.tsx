import Link from "next/link";
import { connection } from "next/server";

import { LocalTime } from "@/components/shared/local-time";
import { Badge } from "@/components/ui/badge";
import { CLAY_COMPANY_CREDIT_ESTIMATE } from "@/lib/clay";
import { getServerEnv } from "@/lib/env";
import { createClayClient } from "@/server/clay/client";
import { clayUsageSummary, refreshOpenEnrichments } from "@/server/clay/enrichment";
import { personEnrichmentSummary } from "@/server/clay/person";
import { getCurrentWorkspace } from "@/server/workspace";

/** Live Clay status: credit balance (free endpoint), observed usage and recent enrichment runs. */
export async function ClayStatus() {
  await connection();
  const env = getServerEnv();
  const workspace = await getCurrentWorkspace();
  const configured = !!env.CLAY_API_KEY;

  let balance: {
    balance: number;
    actionExecutionBalance: number | null;
  } | null = null;
  let balanceError: string | null = null;
  if (configured) {
    await refreshOpenEnrichments(workspace.id).catch(() => undefined);
    try {
      balance = await createClayClient().creditBalance();
    } catch (e) {
      balanceError = e instanceof Error ? e.message : "Unknown error";
    }
  }
  const [usage, people] = await Promise.all([clayUsageSummary(workspace.id), personEnrichmentSummary(workspace.id)]);

  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[14rem_1fr]">
        <dt className="text-muted-foreground">API key</dt>
        <dd>{configured ? <Badge variant="success">Configured (server-side)</Badge> : <Badge variant="secondary">Not set: CLAY_API_KEY</Badge>}</dd>
        <dt className="text-muted-foreground">Credit balance</dt>
        <dd>
          {balance ? (
            <>
              <span className="font-medium">{balance.balance.toLocaleString()} credits</span>
              {balance.actionExecutionBalance !== null ? (
                <span className="text-muted-foreground"> · {balance.actionExecutionBalance.toLocaleString()} action executions</span>
              ) : null}
            </>
          ) : configured ? (
            <span className="text-destructive">Unavailable: {balanceError}</span>
          ) : (
            "Not configured"
          )}
        </dd>
        <dt className="text-muted-foreground">Auto-enrich before qualification</dt>
        <dd>
          {env.CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION ? <Badge variant="success">On</Badge> : <Badge variant="secondary">Off</Badge>}
          <span className="ml-2 text-xs text-muted-foreground">
            Set <code className="font-mono">CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION</code>; it only runs when key company data is missing, and the Qualify dialog
            lets you change it per run.
          </span>
        </dd>
        <dt className="text-muted-foreground">Estimated cost</dt>
        <dd>≈ {CLAY_COMPANY_CREDIT_ESTIMATE} credit per company (measured on live runs; Clay pricing can change)</dd>
        <dt className="text-muted-foreground">Company enrichment usage</dt>
        <dd>
          {usage.runs} run{usage.runs === 1 ? "" : "s"}: {usage.succeeded} succeeded, {usage.failed} failed
          {usage.inProgress ? `, ${usage.inProgress} in progress` : ""} · {usage.creditsObserved} credits observed
        </dd>
        <dt className="text-muted-foreground">Person enrichment usage</dt>
        <dd>
          {people.runs} run{people.runs === 1 ? "" : "s"} ({people.succeeded} succeeded) · {people.credits} credits observed
          {people.runs > people.measured ? <span className="text-muted-foreground"> ({people.runs - people.measured} without a measurement)</span> : null}
        </dd>
      </dl>

      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Recent enrichment runs</h3>
        {usage.recent.length === 0 ? (
          <p className="text-muted-foreground">No Clay enrichments yet. Run one from a company profile or the Companies page.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border">
            {usage.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0">
                  <Link href={`/companies/${r.companyId}`} className="font-medium hover:underline">
                    {r.companyName}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    · {r.payload?.source ?? "manual"} · <LocalTime date={r.createdAt} relative />
                    {r.status === "succeeded" ? ` · ${r.fieldsUpdated.length} field${r.fieldsUpdated.length === 1 ? "" : "s"} filled` : ""}
                    {r.payload?.credits?.perCompany != null ? ` · ${r.payload.credits.perCompany} credits` : ""}
                  </span>
                  {r.errorMessage ? <span className="block text-xs text-destructive">{r.errorMessage}</span> : null}
                </span>
                <Badge variant={r.status === "succeeded" ? "success" : r.status === "failed" ? "destructive" : "secondary"}>{r.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
