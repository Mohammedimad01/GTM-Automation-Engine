import { connection } from "next/server";
import { CircleCheck, CircleDashed, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { getIntegrationStatus, type IntegrationStatus } from "@/lib/env";

/** Server Component: reads env at request time, renders names and booleans only. */
export async function IntegrationStatusList() {
  await connection();

  let integrations: IntegrationStatus[];
  try {
    integrations = getIntegrationStatus();
  } catch (error) {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <pre className="whitespace-pre-wrap font-sans">{error instanceof Error ? error.message : "Invalid environment"}</pre>
      </div>
    );
  }

  return (
    <ul className="divide-y rounded-md border">
      {integrations.map((integration) => (
        <li key={integration.key} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            {integration.configured ? (
              <CircleCheck className="size-4 text-success" aria-hidden />
            ) : (
              <CircleDashed className="size-4 text-muted-foreground" aria-hidden />
            )}
            <div className="flex flex-col">
              <span className="text-sm font-medium">{integration.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{integration.requires.join(", ")}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline">Phase {integration.phase}</Badge>
            {integration.configured ? (
              <Badge variant="success">Credentials set</Badge>
            ) : (
              <Badge variant="secondary">Not configured</Badge>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
