import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/automations");

export const metadata = { title: item?.title };

export default function AutomationsPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "Available n8n workflows and status",
      "Execution history with success/failure",
      "Authenticated (HMAC) webhooks",
      "Error details and retry",
      ]}
    />
  );
}
