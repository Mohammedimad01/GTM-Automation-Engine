import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/leads");

export const metadata = { title: item?.title };

export default function LeadsPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "Add a lead manually with validation",
      "Import leads from CSV with row-level error reporting",
      "Edit and delete leads",
      "Search, filter by industry and status",
      "Sort by ICP score",
      "Lead detail view with activity history",
      ]}
    />
  );
}
