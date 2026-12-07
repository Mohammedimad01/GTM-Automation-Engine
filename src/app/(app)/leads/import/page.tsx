import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { OwnerOnly, ReadOnlyHint } from "@/components/auth/owner-context";
import { CsvImportWizard } from "@/components/import/csv-import-wizard";
import { PageHeader } from "@/components/shared/page-header";

export const metadata = { title: "Import leads" };

export default function ImportLeadsPage() {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/leads" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Leads
      </Link>
      <PageHeader
        title="Import leads from CSV"
        description="Upload a file, map its columns, review duplicates and errors, then import. Nothing is saved until you confirm."
      />
      <OwnerOnly fallback={<ReadOnlyHint>CSV import is available to the signed-in owner. This is a read-only demo.</ReadOnlyHint>}>
        <CsvImportWizard />
      </OwnerOnly>
    </div>
  );
}
