import { Suspense } from "react";

import { OwnerOnly } from "@/components/auth/owner-context";
import { BulkEnrichButton } from "@/components/clay/bulk-enrich-button";
import { AddCompanyButton } from "@/components/companies/add-company-button";
import { PageHeader } from "@/components/shared/page-header";
import { TableSkeleton } from "@/components/shared/table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

import { CompaniesView } from "./companies-view";

export const metadata = { title: "Companies" };

export default function CompaniesPage({ searchParams }: PageProps<"/companies">) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Companies"
        description="Company profiles, enrichment history and associated leads."
        actions={
          <div className="flex gap-2">
            <OwnerOnly>
              <BulkEnrichButton />
              <AddCompanyButton />
            </OwnerOnly>
          </div>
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
        <CompaniesView searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
