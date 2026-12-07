import { DraftCard, type DraftView } from "@/components/outreach/draft-card";
import { OUTREACH_CHANNELS } from "@/lib/outreach";

/** Latest version per channel up front; earlier versions are kept and listed underneath. */
export function DraftsList({ drafts }: { drafts: DraftView[] }) {
  if (drafts.length === 0) return <p className="text-sm text-muted-foreground">No drafts yet.</p>;
  const latest = OUTREACH_CHANNELS.map((c) => drafts.find((d) => d.channel === c)).filter((d): d is DraftView => !!d);
  const older = drafts.filter((d) => !latest.includes(d));
  return (
    <div className="flex flex-col gap-4">
      {latest.map((d) => (
        <DraftCard key={d.id} draft={d} />
      ))}
      {older.length > 0 ? (
        <details className="rounded-md border">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Earlier versions ({older.length})</summary>
          <div className="flex flex-col gap-3 p-3">
            {older.map((d) => (
              <DraftCard key={d.id} draft={d} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
