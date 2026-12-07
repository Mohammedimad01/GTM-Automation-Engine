import { Suspense } from "react";

import { HubSpotStatus } from "@/app/(app)/settings/hubspot-status";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HUBSPOT_CONTACT_MAPPING, HUBSPOT_FIELD_LABELS, type HubSpotMappedField } from "@/lib/hubspot";

export const metadata = { title: "CRM Integration" };

export default function CrmPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="CRM Integration" description="HubSpot connection, field mapping and every contact sync." />
      <Card>
        <CardHeader>
          <CardTitle>HubSpot</CardTitle>
          <CardDescription>
            Sync a lead from its page with “Sync to HubSpot”. Every attempt is listed below, including failures and their reasons.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-64" />}>
            <HubSpotStatus historyLimit={50} />
          </Suspense>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Field mapping</CardTitle>
          <CardDescription>GTM lead fields and the standard HubSpot contact properties they are written to. Empty fields are never sent.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[12rem_1fr] gap-x-4 gap-y-1.5 text-sm">
            {(Object.keys(HUBSPOT_CONTACT_MAPPING) as HubSpotMappedField[]).map((f) => (
              <div key={f} className="contents">
                <dt className="text-muted-foreground">{HUBSPOT_FIELD_LABELS[f]}</dt>
                <dd className="font-mono text-xs leading-5">{HUBSPOT_CONTACT_MAPPING[f]}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
