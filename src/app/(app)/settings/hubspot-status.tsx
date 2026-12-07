import Link from "next/link";
import { connection } from "next/server";

import { HubSpotConnectionActions } from "@/components/hubspot/hubspot-connection-actions";
import { HubSpotSyncHistory } from "@/components/hubspot/sync-history";
import { LocalTime } from "@/components/shared/local-time";
import { Badge } from "@/components/ui/badge";
import { HUBSPOT_API_VERSION, HUBSPOT_REQUIRED_SCOPES, hubspotContactUrl } from "@/lib/hubspot";
import { isOwner } from "@/server/auth";
import { hubspotStatus, listHubSpotSyncHistory } from "@/server/hubspot/sync";
import { getCurrentWorkspace } from "@/server/workspace";

const statusBadge = {
  connected: <Badge variant="success">Connected</Badge>,
  disconnected: <Badge variant="secondary">Disconnected</Badge>,
  error: <Badge variant="destructive">Error</Badge>,
  not_set_up: <Badge variant="secondary">Not connected</Badge>,
};

/** HubSpot connection (status from the database; "Re-check" calls HubSpot) and recent sync history. */
export async function HubSpotStatus({ historyLimit = 8 }: { historyLimit?: number }) {
  await connection();
  const workspace = await getCurrentWorkspace();
  const [status, history, owner] = await Promise.all([hubspotStatus(workspace.id), listHubSpotSyncHistory(workspace.id, historyLimit), isOwner()]);
  const url = (id: string) => hubspotContactUrl(status.account, id);

  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[14rem_1fr]">
        {owner ? (
          <>
            <dt className="text-muted-foreground">Access token</dt>
            <dd>
              {status.tokenConfigured ? (
                <Badge variant="success">Set (server-side)</Badge>
              ) : (
                <span>
                  <Badge variant="secondary">Not set</Badge>{" "}
                  <span className="text-xs text-muted-foreground">
                    Create a private app in HubSpot and set <code className="font-mono">HUBSPOT_ACCESS_TOKEN</code> on the server.
                  </span>
                </span>
              )}
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Connection</dt>
        <dd className="flex flex-col gap-1">
          <span>
            {statusBadge[status.status]}
            {status.lastCheckedAt ? (
              <span className="ml-2 text-xs text-muted-foreground">
                last verified <LocalTime date={status.lastCheckedAt} relative />
              </span>
            ) : null}
          </span>
          {status.lastError ? <span className="text-xs text-destructive">{status.lastError}</span> : null}
        </dd>
        {owner && status.account ? (
          <>
            <dt className="text-muted-foreground">HubSpot account</dt>
            <dd>
              Portal {status.account.portalId} · {status.account.uiDomain} · {status.account.accountType}
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Contacts synced</dt>
        <dd>
          {status.stats.linkedLeads} lead{status.stats.linkedLeads === 1 ? "" : "s"} linked · {status.stats.succeeded} successful sync
          {status.stats.succeeded === 1 ? "" : "s"}, {status.stats.failed} failed
          {status.lastSyncedAt ? (
            <span className="text-muted-foreground">
              {" "}
              · last <LocalTime date={status.lastSyncedAt} relative />
            </span>
          ) : null}
        </dd>
        <dt className="text-muted-foreground">Required permissions</dt>
        <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {HUBSPOT_REQUIRED_SCOPES.map((s) => (
            <code key={s} className="font-mono text-xs break-all">
              {s}
            </code>
          ))}
          <span className="text-xs text-muted-foreground">API version {HUBSPOT_API_VERSION}</span>
        </dd>
        <dt className="text-muted-foreground">Sync policy</dt>
        <dd className="text-xs text-muted-foreground">
          Only leads you approve from their page are sent (create or update, matched by email). Nothing is synced automatically and no emails are sent.
        </dd>
      </dl>
      {owner ? <HubSpotConnectionActions status={status.status} tokenConfigured={status.tokenConfigured} /> : null}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="font-medium">Recent HubSpot activity</h3>
          <Link href="/crm" className="text-xs text-primary hover:underline">
            Full history
          </Link>
        </div>
        <HubSpotSyncHistory items={history} showLead contactUrl={url} />
      </div>
    </div>
  );
}
