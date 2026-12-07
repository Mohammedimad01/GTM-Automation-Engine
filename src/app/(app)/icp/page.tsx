import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/icp");

export const metadata = { title: item?.title };

export default function IcpBuilderPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "Target industries and locations",
      "Company size ranges",
      "Target job titles",
      "Business characteristics",
      "Exclusion criteria",
      "Saved ICP profiles in PostgreSQL",
      ]}
    />
  );
}
