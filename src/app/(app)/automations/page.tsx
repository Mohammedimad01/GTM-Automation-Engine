import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { CheckCircle2, CircleDashed, Download, Workflow } from "lucide-react";

import { OwnerOnly, ReadOnlyHint } from "@/components/auth/owner-context";
import { RunWorkflowForm } from "@/components/automation/run-workflow-form";
import { EmptyState } from "@/components/shared/empty-state";
import { ListToolbar } from "@/components/shared/list-toolbar";
import { LocalTime } from "@/components/shared/local-time";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { leadDisplayName } from "@/lib/display";
import { leadListQuerySchema } from "@/lib/validation/leads";
import { isOwner } from "@/server/auth";
import { automationConfig, listRuns, type Run, type RunStatus } from "@/server/automation/runs";
import { ensureWorkflows, WORKFLOW_DEFINITIONS, WORKFLOW_KEYS, type WorkflowKey } from "@/server/automation/workflows";
import { listLeads } from "@/server/leads";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "Automation Center" };

const statusBadge: Record<RunStatus, { label: string; variant: "secondary" | "default" | "success" | "destructive" }> = {
  pending: { label: "Pending", variant: "secondary" },
  running: { label: "Running", variant: "default" },
  succeeded: { label: "Succeeded", variant: "success" },
  failed: { label: "Failed", variant: "destructive" },
};

export default function AutomationsPage({ searchParams }: PageProps<"/automations">) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Automation Center" description="n8n workflows for lead qualification and outreach: configuration, manual runs and execution history." />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <AutomationCenter searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function formatDuration(ms: number | null) {
  if (ms === null) return "Not finished";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

async function AutomationCenter({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const raw = await searchParams;
  const filterWorkflow = WORKFLOW_KEYS.includes(raw.workflow as WorkflowKey) ? (raw.workflow as WorkflowKey) : undefined;
  const filterStatus = ["pending", "running", "succeeded", "failed"].includes(String(raw.status)) ? (raw.status as RunStatus) : undefined;

  const workspace = await getCurrentWorkspace();
  const [workflows, runs, allRuns, recentLeads] = await Promise.all([
    ensureWorkflows(workspace.id),
    listRuns(workspace.id, { workflowKey: filterWorkflow, status: filterStatus, limit: 100 }),
    listRuns(workspace.id, { limit: 200 }),
    listLeads(workspace.id, leadListQuerySchema.parse({ pageSize: "100" })),
  ]);
  const config = automationConfig();
  const owner = await isOwner();
  const leadOptions = recentLeads.items.map((l) => ({ id: l.id, name: `${leadDisplayName(l)}${l.icpScore !== null ? ` · ${l.icpScore}` : ""}` }));

  return (
    <>
      {config.configured ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 px-4 py-3 text-sm">
          <CheckCircle2 className="size-4 text-success" aria-hidden /> n8n is configured. Webhooks are authenticated with your shared secret; each run gets its own short-lived token.
        </div>
      ) : (
        <div className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground shadow-card">
          {owner ? (
            <>
              n8n is not connected yet. Set <code className="font-mono text-xs text-foreground">{config.missing.join(", ")}</code>, then import the workflow files below into
              n8n. Setup steps are in <code className="font-mono text-xs text-foreground">docs/WORKFLOWS.md</code>.
            </>
          ) : (
            <>n8n is not connected to this demo deployment. The workflow files below can be downloaded and imported into any n8n instance.</>
          )}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        {workflows.map((w) => {
          const key = w.key as WorkflowKey;
          const runsForWorkflow = allRuns.filter((r) => r.workflowKey === key);
          const last = runsForWorkflow[0];
          const failed = runsForWorkflow.filter((r) => r.status === "failed").length;
          return (
            <Card key={w.id}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Workflow className="size-4 text-primary" aria-hidden /> {w.name}
                </CardTitle>
                <CardDescription>{w.description}</CardDescription>
                <CardAction>
                  <Button asChild variant="outline" size="sm">
                    <a href={`/api/workflows/${key}/definition`} download>
                      <Download aria-hidden /> n8n JSON
                    </a>
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-xs text-muted-foreground">Status</dt>
                    <dd>{w.isActive ? <Badge variant="success">Enabled</Badge> : <Badge variant="outline">Disabled</Badge>}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Webhook</dt>
                    <dd className="truncate font-mono text-xs" title={`/webhook/${w.webhookPath}`}>
                      /{WORKFLOW_DEFINITIONS[key].webhookPath}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Last run</dt>
                    <dd>{last ? <Badge variant={statusBadge[last.status as RunStatus].variant}>{statusBadge[last.status as RunStatus].label}</Badge> : <span className="text-muted-foreground">Never</span>}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Runs / failed</dt>
                    <dd className="tabular-nums">
                      {runsForWorkflow.length} / {failed}
                    </dd>
                  </div>
                </dl>
                <OwnerOnly fallback={<ReadOnlyHint>Running workflows is available to the signed-in owner.</ReadOnlyHint>}>
                  <RunWorkflowForm workflowKey={key} leads={leadOptions} disabled={config.configured ? undefined : "Configure n8n to run workflows from here."} />
                </OwnerOnly>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Execution history</CardTitle>
          <CardDescription>Every run, whether started here, by a new lead, or by n8n itself. Expand a row for inputs, step results and errors.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ListToolbar
            basePath="/automations"
            search=""
            searchPlaceholder="Filter by workflow and status"
            filters={[
              {
                name: "workflow",
                label: "Workflow",
                value: filterWorkflow ?? "all",
                defaultValue: "all",
                options: [{ value: "all", label: "All workflows" }, ...WORKFLOW_KEYS.map((k) => ({ value: k, label: WORKFLOW_DEFINITIONS[k].name }))],
              },
              {
                name: "status",
                label: "Status",
                value: filterStatus ?? "all",
                defaultValue: "all",
                options: [{ value: "all", label: "All statuses" }, ...Object.entries(statusBadge).map(([value, s]) => ({ value, label: s.label }))],
              },
            ]}
            hideSearch
          />
          {runs.length === 0 ? (
            <EmptyState icon={CircleDashed} title="No executions yet" description="Run a workflow above, or create a lead with N8N_AUTO_QUALIFY=true." className="py-8" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Workflow</TableHead>
                  <TableHead>Lead</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((r) => (
                  <RunRow key={r.id} run={r} />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function RunRow({ run }: { run: Run }) {
  const s = statusBadge[run.status as RunStatus];
  const steps = Object.entries(run.output?.steps ?? {});
  return (
    <TableRow className="align-top">
      <TableCell className="whitespace-normal">{run.workflowName}</TableCell>
      <TableCell>
        {run.leadId && run.leadName ? (
          <Link href={`/leads/${run.leadId}`} className="hover:underline">
            {run.leadName}
          </Link>
        ) : (
          <span className="text-muted-foreground">Deleted lead</span>
        )}
      </TableCell>
      <TableCell>
        <Badge variant={s.variant}>{s.label}</Badge>
      </TableCell>
      <TableCell className="text-muted-foreground">{run.input.trigger === "app" ? "App" : "n8n"}</TableCell>
      <TableCell className="text-muted-foreground">
        <LocalTime date={run.startedAt ?? run.createdAt} relative />
      </TableCell>
      <TableCell className="text-right tabular-nums text-muted-foreground">{formatDuration(run.durationMs)}</TableCell>
      <TableCell className="max-w-96 whitespace-normal">
        {run.errorMessage ? <p className="mb-1 text-xs text-destructive">{run.errorMessage}</p> : null}
        <details>
          <summary className="cursor-pointer text-xs text-primary">Inspect</summary>
          <dl className="mt-2 grid gap-1 text-xs">
            <div>
              <dt className="inline text-muted-foreground">Run id: </dt>
              <dd className="inline font-mono">{run.id}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">n8n execution: </dt>
              <dd className="inline font-mono">{run.n8nExecutionId ?? "None"}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">Idempotency key: </dt>
              <dd className="inline font-mono break-all">{run.input.idempotencyKey}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">Steps: </dt>
              <dd className="inline">{steps.length ? steps.map(([k, v]) => `${k} (${v.state})`).join(", ") : "none"}</dd>
            </div>
            {run.output?.result ? (
              <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap">{JSON.stringify(run.output.result, null, 2)}</pre>
            ) : null}
          </dl>
        </details>
      </TableCell>
    </TableRow>
  );
}
