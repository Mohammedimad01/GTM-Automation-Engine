import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/analytics");

export const metadata = { title: item?.title };

export default function AnalyticsPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "Lead generation over time",
      "Qualification rates",
      "Industry and source distribution",
      "Pipeline stages",
      "Outreach and CRM sync activity",
      ]}
    />
  );
}
