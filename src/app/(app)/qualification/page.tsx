import { notFound } from "next/navigation";

import { ModulePlaceholder } from "@/components/shared/module-placeholder";
import { getNavItem } from "@/config/navigation";

const item = getNavItem("/qualification");

export const metadata = { title: item?.title };

export default function QualificationPage() {
  if (!item) notFound();
  return (
    <ModulePlaceholder
      item={item}
      plannedCapabilities={[
      "ICP match analysis using only known data",
      "0–100 fit score with category",
      "Reasoning and missing-information list",
      "Recommended next action",
      "Zod-validated structured JSON output",
      ]}
    />
  );
}
