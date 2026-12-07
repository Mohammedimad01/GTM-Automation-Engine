import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/outreach");

export const metadata = { title: item?.title };

export default function OutreachPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "Personalized email drafts",
      "LinkedIn connection and follow-up drafts",
      "Edit, regenerate and save",
      "Human approval required before any send",
      ]}
    />
  );
}
