import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Building2, FileUp, Gauge, Target, UserCheck, Users } from "lucide-react";

import { OwnerOnly } from "@/components/auth/owner-context";
import { BarList, type BarDatum } from "@/components/dashboard/bar-list";
import { ActivityList } from "@/components/shared/activity-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { fitCategoryLabels, leadSourceLabels, type FitCategory } from "@/lib/domain";
import { formatNumber, formatPercent } from "@/lib/format";
import { getDashboardMetrics } from "@/server/dashboard";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Dashboard" description="GTM performance at a glance. Every number is computed live from your database." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Dashboard />
      </Suspense>
    </div>
  );
}

async function Dashboard() {
  await connection();
  const workspace = await getCurrentWorkspace();
  const m = await getDashboardMetrics(workspace.id);
  const t = m.totals;

  const tiles = (
    <section aria-label="Key metrics" className="grid grid-cols-2 gap-4 lg:grid-cols-5">
      <StatCard label="Total leads" icon={Users} value={formatNumber(t.leads)} />
      <StatCard
        label="Qualified leads"
        icon={UserCheck}
        value={formatNumber(t.qualifiedLeads)}
        hint={t.leads ? `${formatPercent(t.qualifiedLeads, t.leads)} of leads · status Qualified or later` : "Status Qualified or later"}
      />
      <StatCard
        label="High-fit leads"
        icon={Target}
        value={formatNumber(t.highFitLeads)}
        hint={t.scoredLeads ? `of ${formatNumber(t.scoredLeads)} AI-scored leads` : "Set by AI qualification"}
      />
      <StatCard
        label="Avg. ICP score"
        icon={Gauge}
        value={t.averageIcpScore}
        hint={t.averageIcpScore === null ? "No leads scored yet" : `across ${formatNumber(t.scoredLeads)} scored leads`}
      />
      <StatCard label="Companies" icon={Building2} value={formatNumber(t.companies)} />
    </section>
  );

  if (t.leads === 0) {
    return (
      <>
        {tiles}
        <EmptyState
          icon={Users}
          title="No leads yet"
          description="Charts and activity appear once leads are in the database. Import a CSV or add leads manually to get started."
          action={
            <div className="flex gap-2">
              <OwnerOnly>
                <Button asChild>
                  <Link href="/leads/import">
                    <FileUp aria-hidden /> Import CSV
                  </Link>
                </Button>
              </OwnerOnly>
              <Button asChild variant="outline">
                <Link href="/leads">Go to leads</Link>
              </Button>
            </div>
          }
        />
      </>
    );
  }

  const industryData: BarDatum[] = m.leadsByIndustry.map((d) => ({
    key: d.key,
    count: d.count,
    label: d.key === "__other__" ? "Other industries" : d.key === "__unknown__" ? "Unknown industry" : d.key,
    muted: d.key === "__unknown__",
  }));
  const sourceData: BarDatum[] = m.leadsBySource.map((d) => ({ key: d.key, label: leadSourceLabels[d.key], count: d.count }));
  const fitData: BarDatum[] = m.qualification.map((d) => ({
    key: d.key,
    label: d.key === "unscored" ? "Not scored" : fitCategoryLabels[d.key as FitCategory],
    count: d.count,
    muted: d.key === "unscored",
  }));

  return (
    <>
      {tiles}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Leads by industry</CardTitle>
            <CardDescription>Industry of each lead&apos;s company</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList label="Leads by industry" data={industryData} total={t.leads} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Lead sources</CardTitle>
            <CardDescription>Where leads came from</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList label="Leads by source" data={sourceData} total={t.leads} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Qualification</CardTitle>
            <CardDescription>
              {t.scoredLeads ? `ICP fit of ${formatNumber(t.scoredLeads)} scored leads` : "No leads scored yet. Qualify a lead from its page."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BarList label="Leads by ICP fit" data={fitData} total={t.leads} />
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
          <CardAction>
            <Button asChild variant="ghost" size="sm">
              <Link href="/leads">View leads</Link>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <ActivityList items={m.recentActivity} />
        </CardContent>
      </Card>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-[104px]" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-64" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}
