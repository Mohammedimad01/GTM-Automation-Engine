import { Suspense } from "react";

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
          <CardTitle>Integrations</CardTitle>
          <CardDescription>
            Credentials are read from server environment variables (<code className="font-mono text-xs">.env.local</code>{" "}
            locally, Vercel project settings in production). &ldquo;Credentials set&rdquo; means the variables exist; it does not
            mean the connection has been tested.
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
