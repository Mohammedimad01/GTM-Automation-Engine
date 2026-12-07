import { Suspense } from "react";
import { connection } from "next/server";
import { Bot, Gauge, Mail, UploadCloud, UserCheck, Users } from "lucide-react";

import { BarList, type BarDatum } from "@/components/dashboard/bar-list";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { fitCategoryLabels, leadSourceLabels, type FitCategory } from "@/lib/domain";
import { formatNumber, formatPercent } from "@/lib/format";
import { outreachChannelLabels } from "@/lib/outreach";
import { getAnalyticsMetrics, type StatusCounts } from "@/server/analytics";
import { getDashboardMetrics } from "@/server/dashboard";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "Analytics" };

export default function AnalyticsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Analytics" description="Pipeline and automation metrics, computed live from the database. Nothing is estimated or sampled." />
      <Suspense fallback={<AnalyticsSkeleton />}>
        <Analytics />
      </Suspense>
    </div>
  );
}

const draftStatusLabels: Record<string, string> = { draft: "Awaiting approval", approved: "Approved", rejected: "Rejected", sent: "Marked sent" };

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Outcomes({ s, unit }: { s: StatusCounts; unit: string }) {
  const total = s.succeeded + s.failed + s.inProgress;
  const data: BarDatum[] = [
    { key: "succeeded", label: "Succeeded", count: s.succeeded },
    { key: "failed", label: "Failed", count: s.failed, destructive: true },
    ...(s.inProgress ? [{ key: "in_progress", label: "In progress", count: s.inProgress, muted: true }] : []),
  ];
  return <BarList label={`${unit} by outcome`} data={data} total={total} unit={unit} />;
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-right tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

async function Analytics() {
  await connection();
  const workspace = await getCurrentWorkspace();
  const [m, a] = await Promise.all([getDashboardMetrics(workspace.id), getAnalyticsMetrics(workspace.id)]);
  const t = m.totals;
  const approved = a.outreach.byStatus.find((d) => d.key === "approved")?.count ?? 0;
  const crmTotal = a.crm.succeeded + a.crm.failed + a.crm.inProgress;
  const enrichTotal = a.enrichment.succeeded + a.enrichment.failed + a.enrichment.inProgress;

  return (
    <>
      <section aria-label="Key metrics" className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Total leads" icon={Users} value={formatNumber(t.leads)} />
        <StatCard
          label="Qualified leads"
          icon={UserCheck}
          value={formatNumber(t.qualifiedLeads)}
          hint={t.leads ? `${formatPercent(t.qualifiedLeads, t.leads)} of leads` : "Status Qualified or later"}
        />
        <StatCard
          label="Avg. ICP score"
          icon={Gauge}
          value={t.averageIcpScore}
          hint={t.averageIcpScore === null ? "No leads scored yet" : `${formatNumber(t.scoredLeads)} scored leads`}
        />
        <StatCard
          label="AI qualifications"
          icon={Bot}
          value={formatNumber(a.qualification.runs)}
          hint={`${formatNumber(a.qualification.leadsScored)} distinct leads`}
        />
        <StatCard
          label="Outreach drafts"
          icon={Mail}
          value={formatNumber(a.outreach.total)}
          hint={`${formatNumber(approved)} approved · none sent by the app`}
        />
        <StatCard
          label="HubSpot contacts"
          icon={UploadCloud}
          value={formatNumber(a.crm.contactsLinked)}
          hint={a.crm.connected === null ? "HubSpot not set up" : a.crm.connected ? "Connected" : "Not connected"}
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Leads by industry</CardTitle>
            <CardDescription>Industry of each lead&apos;s company</CardDescription>
          </CardHeader>
          <CardContent>
            {t.leads ? (
              <BarList
                label="Leads by industry"
                total={t.leads}
                data={m.leadsByIndustry.map((d) => ({
                  key: d.key,
                  count: d.count,
                  label: d.key === "__other__" ? "Other industries" : d.key === "__unknown__" ? "Unknown industry" : d.key,
                  muted: d.key === "__unknown__",
                }))}
              />
            ) : (
              <Empty>No leads yet.</Empty>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Lead sources</CardTitle>
            <CardDescription>Where leads came from</CardDescription>
          </CardHeader>
          <CardContent>
            {t.leads ? (
              <BarList
                label="Leads by source"
                total={t.leads}
                data={m.leadsBySource.map((d) => ({ key: d.key, label: leadSourceLabels[d.key], count: d.count }))}
              />
            ) : (
              <Empty>No leads yet.</Empty>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Qualification breakdown</CardTitle>
            <CardDescription>Latest ICP fit per lead</CardDescription>
          </CardHeader>
          <CardContent>
            {t.leads ? (
              <BarList
                label="Leads by ICP fit"
                total={t.leads}
                data={m.qualification.map((d) => ({
                  key: d.key,
                  label: d.key === "unscored" ? "Not scored" : fitCategoryLabels[d.key as FitCategory],
                  count: d.count,
                  muted: d.key === "unscored",
                }))}
              />
            ) : (
              <Empty>No leads yet.</Empty>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Clay enrichment</CardTitle>
            <CardDescription>Company enrichment runs and what they filled</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {enrichTotal ? (
              <>
                <Outcomes s={a.enrichment} unit="runs" />
                <Facts
                  items={[
                    ["Companies enriched", formatNumber(a.enrichment.companiesEnriched)],
                    ["Empty fields filled", formatNumber(a.enrichment.fieldsFilled)],
                    ["Clay credits observed", formatNumber(a.enrichment.creditsObserved)],
                  ]}
                />
              </>
            ) : (
              <Empty>No enrichment runs yet. Enrich a company from its page or in bulk from Companies.</Empty>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Outreach drafts</CardTitle>
            <CardDescription>Drafts need human approval; the app never sends messages</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {a.outreach.total ? (
              <>
                <BarList
                  label="Drafts by status"
                  unit="drafts"
                  total={a.outreach.total}
                  data={a.outreach.byStatus.map((d) => ({ key: d.key, label: draftStatusLabels[d.key] ?? d.key, count: d.count, muted: d.key === "rejected" }))}
                />
                <BarList
                  label="Drafts by channel"
                  unit="drafts"
                  total={a.outreach.total}
                  data={a.outreach.byChannel.map((d) => ({
                    key: d.key,
                    label: outreachChannelLabels[d.key as keyof typeof outreachChannelLabels] ?? d.key,
                    count: d.count,
                  }))}
                />
              </>
            ) : (
              <Empty>No drafts yet. Generate one from a qualified lead.</Empty>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>CRM synchronization</CardTitle>
            <CardDescription>Approved leads sent to HubSpot</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {crmTotal ? (
              <>
                <Outcomes s={a.crm} unit="sync attempts" />
                <Facts
                  items={[
                    ["Contacts created", formatNumber(a.crm.created)],
                    ["Contacts updated", formatNumber(a.crm.updated)],
                    ["Leads linked to a contact", formatNumber(a.crm.contactsLinked)],
                  ]}
                />
              </>
            ) : (
              <Empty>No CRM syncs yet. Sync an approved lead from its page.</Empty>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Workflow executions</CardTitle>
            <CardDescription>n8n runs recorded by the app</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {a.workflows.byWorkflow.some((w) => w.succeeded + w.failed + w.inProgress > 0) ? (
              a.workflows.byWorkflow.map((w) => (
                <div key={w.key} className="flex flex-col gap-2">
                  <p className="text-sm font-medium">{w.name}</p>
                  {w.succeeded + w.failed + w.inProgress ? <Outcomes s={w} unit="runs" /> : <Empty>No runs yet.</Empty>}
                </div>
              ))
            ) : (
              <Empty>No workflow runs yet. Configure n8n and run a workflow from the Automation Center.</Empty>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Leads added per week</CardTitle>
          <CardDescription>Last 8 weeks (week starting Monday, UTC)</CardDescription>
        </CardHeader>
        <CardContent>
          {a.leadsByWeek.some((w) => w.count) ? (
            <BarList
              label="Leads added per week"
              total={a.leadsByWeek.reduce((s, w) => s + w.count, 0)}
              data={a.leadsByWeek.map((w) => ({ key: w.week, label: `Week of ${w.week}`, count: w.count }))}
            />
          ) : (
            <Empty>No leads added in the last 8 weeks.</Empty>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading analytics">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-[104px]" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-56" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-56" />
        ))}
      </div>
    </div>
  );
}
