import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/companies");

export const metadata = { title: item?.title };

export default function CompaniesPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "Company profiles: website, industry, employee count",
      "Business description",
      "Enrichment history (Clay) with source and timestamp",
      "Associated contacts",
      ]}
    />
  );
}
