import { LocalTime } from "@/components/shared/local-time";
import { Badge } from "@/components/ui/badge";
import type { CompanyEnrichment } from "@/server/clay/enrichment";

const labels: Record<string, string> = {
  domain: "domain",
  website: "website",
  industry: "industry",
  employeeCount: "employee count",
  city: "city",
  country: "country",
  description: "description",
  linkedinUrl: "LinkedIn",
};
const sourceLabel: Record<string, string> = {
  manual: "Manual",
  bulk: "Bulk",
  qualification: "Before qualification",
};

/** Every enrichment run, newest first. Runs are never overwritten. */
export function EnrichmentHistory({ runs }: { runs: CompanyEnrichment[] }) {
  if (!runs.length)
    return (
      <p className="text-sm text-muted-foreground">
        No enrichment runs yet. Each Clay run will be listed here with the fields it filled and the credits it used.
      </p>
    );
  return (
    <ol className="flex flex-col gap-3">
      {runs.map((run) => {
        const p = run.payload;
        const kept = p?.plan?.kept ?? [];
        const credits = p?.credits?.perCompany ?? null;
        return (
          <li key={run.id} className="flex flex-col gap-1 border-b pb-3 text-sm last:border-0">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium capitalize">
                {run.provider.replace("_", " ")}
                {p?.source ? <span className="font-normal text-muted-foreground"> · {sourceLabel[p.source] ?? p.source}</span> : null}
                {p?.overwrite ? <span className="font-normal text-warning"> · overwrite</span> : null}
              </span>
              <Badge variant={run.status === "succeeded" ? "success" : run.status === "failed" ? "destructive" : "secondary"}>{run.status}</Badge>
            </div>
            <span className="text-xs text-muted-foreground">
              <LocalTime date={run.createdAt} relative />
              {credits !== null ? ` · ${credits} credit${credits === 1 ? "" : "s"}` : run.status === "succeeded" ? "" : ""}
            </span>
            {run.status === "succeeded" ? (
              <span className="text-xs">
                {run.fieldsUpdated.length ? `Filled ${run.fieldsUpdated.map((f) => labels[f] ?? f).join(", ")}` : "No empty fields to fill"}
                {kept.length ? <span className="text-muted-foreground"> · kept existing {kept.map((f) => labels[f] ?? f).join(", ")}</span> : null}
              </span>
            ) : null}
            {p?.mapped?.warnings.length ? <span className="text-xs text-warning">{p.mapped.warnings.join("; ")}</span> : null}
            {run.errorMessage ? <span className="text-xs text-destructive">{run.errorMessage}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
