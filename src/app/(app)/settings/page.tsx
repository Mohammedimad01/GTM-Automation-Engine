import { Suspense } from "react";

import { ClayStatus } from "@/app/(app)/settings/clay-status";
import { DatabaseStatus } from "@/app/(app)/settings/database-status";
import { HubSpotStatus } from "@/app/(app)/settings/hubspot-status";
import { IntegrationStatusList } from "@/app/(app)/settings/integration-status";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Settings" description="Integration status and workspace configuration." />
      <Card>
        <CardHeader>
          <CardTitle>Database</CardTitle>
          <CardDescription>Neon PostgreSQL. Checked with a live query each time this page loads.</CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-20" />}>
            <DatabaseStatus />
          </Suspense>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>HubSpot CRM</CardTitle>
          <CardDescription>Private app connection, contact sync status and history. The access token never leaves the server.</CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-48" />}>
            <HubSpotStatus />
          </Suspense>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Clay enrichment</CardTitle>
          <CardDescription>
            Live credit balance and every enrichment run. Credits are only spent when you confirm a run (or when auto-enrich is on and data is missing).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-40" />}>
            <ClayStatus />
          </Suspense>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Integrations</CardTitle>
          <CardDescription>
            Credentials are read from server environment variables (<code className="font-mono text-xs">.env.local</code> locally, Vercel project settings in
            production). &ldquo;Credentials set&rdquo; means the variables exist; it does not mean the connection has been tested.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense
            fallback={
              <div className="flex flex-col gap-2">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            }
          >
            <IntegrationStatusList />
          </Suspense>
        </CardContent>
      </Card>
    </div>
  );
}
