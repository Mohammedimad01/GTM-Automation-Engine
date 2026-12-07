import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/crm");

export const metadata = { title: item?.title };

export default function CrmPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "HubSpot authentication",
      "Contact create and update",
      "Field mapping",
      "Sync status and logs",
      "Error handling",
      ]}
    />
  );
}
