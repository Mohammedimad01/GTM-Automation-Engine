import { Construction } from "lucide-react";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import type { NavItem } from "@/config/navigation";

type ModulePlaceholderProps = {
  item: NavItem;
  /** What this module will do once built, in plain language. */
  plannedCapabilities: string[];
};

/**
 * Honest placeholder for a module that is not built yet. It states which
 * phase delivers the module instead of showing fake data.
 */
export function ModulePlaceholder({ item, plannedCapabilities }: ModulePlaceholderProps) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={item.title}
        description={item.description}
        actions={<Badge variant="outline">Planned · Phase {item.phase}</Badge>}
      />
      <EmptyState
        icon={Construction}
        title="Not built yet"
        description={`This module becomes functional in Phase ${item.phase}. No data is shown until it is backed by the database.`}
      />
      <section aria-labelledby="planned-heading" className="flex flex-col gap-3">
        <h2 id="planned-heading" className="text-sm font-semibold">
          Planned capabilities
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {plannedCapabilities.map((capability) => (
            <li key={capability} className="rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
              {capability}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
