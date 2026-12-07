import Link from "next/link";
import { Activity, ArrowRightLeft, Building2, Check, FileUp, Mail, Pencil, Sparkles, Target, Trash2, UserPlus, Workflow, X } from "lucide-react";

import { LocalTime } from "@/components/shared/local-time";
import type { ActivityItem } from "@/server/activities";

const icons: Partial<Record<ActivityItem["type"], typeof Activity>> = {
  lead_created: UserPlus,
  lead_updated: Pencil,
  lead_deleted: Trash2,
  lead_status_changed: ArrowRightLeft,
  leads_imported: FileUp,
  company_created: Building2,
  lead_qualified: Sparkles,
  icp_profile_updated: Target,
  outreach_draft_generated: Mail,
  outreach_draft_approved: Check,
  outreach_draft_rejected: X,
  workflow_executed: Workflow,
};

export function ActivityList({ items, emptyText = "No activity yet." }: { items: ActivityItem[]; emptyText?: string }) {
  if (items.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>;
  return (
    <ol className="flex flex-col">
      {items.map((item) => {
        const Icon = icons[item.type] ?? Activity;
        return (
          <li key={item.id} className="flex gap-3 border-b py-3 last:border-0">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
              <Icon className="size-3.5" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm">
                {item.lead ? (
                  <Link href={`/leads/${item.lead.id}`} className="hover:underline">
                    {item.description}
                  </Link>
                ) : (
                  item.description
                )}
              </p>
              <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                <LocalTime date={item.createdAt} relative />
                {item.company ? (
                  <>
                    <span aria-hidden>·</span>
                    <Link href={`/companies/${item.company.id}`} className="hover:underline">
                      {item.company.name}
                    </Link>
                  </>
                ) : null}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
