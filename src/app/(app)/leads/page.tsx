import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { FileUp, Plus } from "lucide-react";

import { OwnerOnly } from "@/components/auth/owner-context";
import { AddLeadButton } from "@/components/leads/add-lead-button";
import { PageHeader } from "@/components/shared/page-header";
import { TableSkeleton } from "@/components/shared/table-skeleton";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { listCompanyOptions } from "@/server/companies";
import { getCurrentWorkspace } from "@/server/workspace";

import { LeadsView } from "./leads-view";

export const metadata = { title: "Leads" };

export default function LeadsPage({ searchParams }: PageProps<"/leads">) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Leads"
        description="Add, import, search and manage prospects."
        actions={
          <OwnerOnly>
            <Button asChild variant="outline">
              <Link href="/leads/import">
                <FileUp aria-hidden /> Import CSV
              </Link>
            </Button>
            <Suspense
              fallback={
                <Button disabled>
                  <Plus aria-hidden /> Add lead
                </Button>
              }
            >
              <AddLeadAction />
            </Suspense>
          </OwnerOnly>
        }
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-4">
            <Skeleton className="h-9" />
            <TableSkeleton columns={6} />
          </div>
        }
      >
        <LeadsView searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function AddLeadAction() {
  await connection();
  const workspace = await getCurrentWorkspace();
  return <AddLeadButton companies={await listCompanyOptions(workspace.id)} />;
}
