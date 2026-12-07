import Link from "next/link";
import { Gauge, Mail, Target, Users, UserCheck } from "lucide-react";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Dashboard" };

/**
 * Phase 1: layout only. Every metric is `null` (rendered as "—") until
 * Phase 3 wires these cards to real database queries.
 */
export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Dashboard" description="GTM performance at a glance." />

      <section aria-label="Key metrics" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Total leads" icon={Users} value={null} />
        <StatCard label="Qualified leads" icon={UserCheck} value={null} />
        <StatCard label="High-fit prospects" icon={Target} value={null} />
        <StatCard label="Avg. ICP score" icon={Gauge} value={null} />
        <StatCard label="Outreach drafts" icon={Mail} value={null} />
      </section>

      <EmptyState
        icon={Users}
        title="No data yet"
        description="Metrics, charts and recent activity appear here once leads are stored in the database (Phase 2–3). Nothing on this page is simulated."
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings">Check integration status</Link>
          </Button>
        }
      />
    </div>
  );
}
