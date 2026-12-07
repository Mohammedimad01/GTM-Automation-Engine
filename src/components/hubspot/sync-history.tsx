import Link from "next/link";

import { LocalTime } from "@/components/shared/local-time";
import { Badge } from "@/components/ui/badge";

type Item = {
  id: string;
  direction: string;
  operation: string;
  status: string;
  externalId: string | null;
  errorMessage: string | null;
  createdAt: Date;
  leadId?: string | null;
  leadName?: string | null;
  details?: unknown;
};

function describe(item: Item) {
  const d = (item.details ?? {}) as { matchedExisting?: boolean; created?: boolean; recoveredMissing?: boolean; check?: string };
  if (item.operation === "lookup") return item.status === "succeeded" ? "Connection check passed" : "Connection check failed";
  if (item.status === "running" || item.status === "pending") return "Syncing…";
  if (item.status === "failed") return item.operation === "create" ? "Create failed" : "Update failed";
  if (d.matchedExisting) return "Linked to existing contact (matched by email)";
  if (d.recoveredMissing) return "Contact was missing in HubSpot: re-linked";
  return item.operation === "create" ? "Contact created" : "Contact updated";
}

/** Sync attempts, newest first. Failures show HubSpot's reason. */
export function HubSpotSyncHistory({ items, showLead = false, contactUrl }: { items: Item[]; showLead?: boolean; contactUrl?: (id: string) => string | null }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">No HubSpot activity yet.</p>;
  return (
    <ul className="flex flex-col divide-y rounded-md border">
      {items.map((item) => {
        const url = item.externalId && contactUrl ? contactUrl(item.externalId) : null;
        return (
          <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span>
                {showLead && item.leadId ? (
                  item.leadName ? (
                    <Link href={`/leads/${item.leadId}`} className="font-medium hover:underline">
                      {item.leadName}
                    </Link>
                  ) : (
                    <span className="font-medium text-muted-foreground">Deleted lead</span>
                  )
                ) : null}
                {showLead && item.leadId ? " · " : null}
                {describe(item)}
                {item.externalId ? (
                  <span className="text-muted-foreground">
                    {" "}
                    ·{" "}
                    {url ? (
                      <a href={url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        contact {item.externalId}
                      </a>
                    ) : (
                      `contact ${item.externalId}`
                    )}
                  </span>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">
                <LocalTime date={item.createdAt} relative />
              </span>
              {item.errorMessage ? <span className="text-xs text-destructive">{item.errorMessage}</span> : null}
            </span>
            <Badge variant={item.status === "succeeded" ? "success" : item.status === "failed" ? "destructive" : "secondary"}>{item.status}</Badge>
          </li>
        );
      })}
    </ul>
  );
}
