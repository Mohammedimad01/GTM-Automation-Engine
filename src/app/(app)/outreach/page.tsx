import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Mail } from "lucide-react";

import { DraftCard } from "@/components/outreach/draft-card";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listDrafts } from "@/server/outreach";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "AI Outreach" };

export default function OutreachPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="AI Outreach"
        description="The approval queue: review, edit, approve or reject AI-written drafts. Generate new drafts from a lead's page. Nothing is ever sent automatically."
      />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Queue />
      </Suspense>
    </div>
  );
}

async function Queue() {
  await connection();
  const workspace = await getCurrentWorkspace();
  const [pending, approved] = await Promise.all([listDrafts(workspace.id, { statuses: ["draft"], limit: 50 }), listDrafts(workspace.id, { statuses: ["approved"], limit: 20 })]);

  if (pending.length + approved.length === 0) {
    return <EmptyState icon={Mail} title="No drafts yet" description="Open a lead and use “Generate outreach”, or run the n8n outreach workflow from the Automation Center." />;
  }
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3" aria-labelledby="pending-heading">
        <h2 id="pending-heading" className="text-sm font-semibold">
          Awaiting approval ({pending.length})
        </h2>
        {pending.length === 0 ? <p className="text-sm text-muted-foreground">Nothing waiting.</p> : null}
        {pending.map((d) => (
          <div key={d.id} className="flex flex-col gap-1">
            <Link href={`/leads/${d.leadId}#outreach`} className="w-fit text-sm text-primary hover:underline">
              {d.leadName}
            </Link>
            <DraftCard draft={d} />
          </div>
        ))}
      </section>
      <section className="flex flex-col gap-3" aria-labelledby="approved-heading">
        <h2 id="approved-heading" className="text-sm font-semibold">
          Recently approved ({approved.length})
        </h2>
        {approved.map((d) => (
          <div key={d.id} className="flex flex-col gap-1">
            <Link href={`/leads/${d.leadId}#outreach`} className="w-fit text-sm text-primary hover:underline">
              {d.leadName}
            </Link>
            <DraftCard draft={d} />
          </div>
        ))}
      </section>
    </div>
  );
}
