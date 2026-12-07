import { AlertTriangle, CheckCircle2, CircleDashed, CircleMinus, CircleX, Lightbulb } from "lucide-react";

import { FitBadge, ScoreBadge } from "@/components/shared/badges";
import { LocalTime } from "@/components/shared/local-time";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CriterionEvaluation } from "@/lib/qualification";
import type { QualificationResult } from "@/server/qualification";

const resultIcon = {
  match: { icon: CheckCircle2, className: "text-success", label: "Match" },
  partial: { icon: CircleMinus, className: "text-warning", label: "Partial" },
  no_match: { icon: CircleX, className: "text-destructive", label: "No match" },
  unknown: { icon: CircleDashed, className: "text-muted-foreground", label: "Unknown" },
} as const;

const basisBadge = {
  verified: { label: "Verified", variant: "success" },
  assumption: { label: "Assumption", variant: "warning" },
  missing: { label: "Missing data", variant: "outline" },
} as const;

function Criterion({ c }: { c: CriterionEvaluation }) {
  const r = resultIcon[c.result];
  const b = basisBadge[c.basis];
  return (
    <li className="flex gap-3 border-b py-2.5 last:border-0">
      <r.icon className={`mt-0.5 size-4 shrink-0 ${r.className}`} aria-label={r.label} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{c.criterion}</span>
          <Badge variant={b.variant}>{b.label}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{c.evidence || "No evidence given."}</p>
      </div>
    </li>
  );
}

export function ProviderBadge({ provider, model }: { provider: string; model: string }) {
  if (provider === "mock") return <Badge variant="warning">Mock AI · deterministic test output</Badge>;
  return (
    <span className="text-xs text-muted-foreground">
      {provider} · {model}
    </span>
  );
}

/** Latest result with full reasoning, then the history of earlier runs. */
export function QualificationPanel({ history }: { history: QualificationResult[] }) {
  const [latest, ...older] = history;
  if (!latest) return null;
  const criteria = [...latest.matchedCriteria, ...latest.unmatchedCriteria];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-baseline gap-1.5">
          <span className="text-4xl font-semibold">
            <ScoreBadge score={latest.score} />
          </span>
          <span className="text-sm text-muted-foreground">/ 100</span>
        </div>
        <FitBadge category={latest.category} />
        <ProviderBadge provider={latest.provider} model={latest.model} />
        <span className="text-xs text-muted-foreground">
          <LocalTime date={latest.createdAt} relative />
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Reasoning</h3>
        <p className="text-sm whitespace-pre-wrap">{latest.reasoning}</p>
      </div>

      <div className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/5 p-3">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Recommended next action</span>
          <p className="text-sm">{latest.recommendedAction}</p>
        </div>
      </div>

      {latest.missingInformation.length > 0 ? (
        <div role="note" className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Missing information ({latest.missingInformation.length})</span>
            <p className="text-xs text-muted-foreground">Not on record, so not used as evidence. Filling these in makes the score more reliable.</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {latest.missingInformation.map((m) => (
                <li key={m}>
                  <Badge variant="outline">{m}</Badge>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Criteria ({criteria.length})</h3>
        <ul>
          {criteria.map((c, i) => (
            <Criterion key={`${c.criterion}-${i}`} c={c} />
          ))}
        </ul>
      </div>

      {older.length > 0 ? (
        <details className="rounded-md border">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Earlier results ({older.length})</summary>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>When</TableHead>
                <TableHead className="text-right">Score</TableHead>
                <TableHead>Fit</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Recommended action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {older.map((h) => (
                <TableRow key={h.id}>
                  <TableCell className="text-muted-foreground">
                    <LocalTime date={h.createdAt} />
                  </TableCell>
                  <TableCell className="text-right">
                    <ScoreBadge score={h.score} />
                  </TableCell>
                  <TableCell>
                    <FitBadge category={h.category} />
                  </TableCell>
                  <TableCell className="text-muted-foreground">{h.provider}</TableCell>
                  <TableCell className="max-w-80 truncate text-muted-foreground" title={h.recommendedAction}>
                    {h.recommendedAction}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </details>
      ) : null}
    </div>
  );
}
