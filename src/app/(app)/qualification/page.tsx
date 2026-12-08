import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Sparkles, Target } from "lucide-react";

import { ProviderBadge } from "@/components/qualification/qualification-panel";
import { FitBadge, ScoreBadge } from "@/components/shared/badges";
import { EmptyState } from "@/components/shared/empty-state";
import { LocalTime } from "@/components/shared/local-time";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { leadListQuerySchema } from "@/lib/validation/leads";
import { getActiveIcp } from "@/server/icp";
import { listLeads } from "@/server/leads";
import { getThresholds, listRecentQualifications } from "@/server/qualification";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "AI Qualification" };

export default function QualificationPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="AI Qualification" description="Leads scored 0–100 against your active ICP, with reasoning, evidence and missing information." />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <QualificationOverview />
      </Suspense>
    </div>
  );
}

async function QualificationOverview() {
  await connection();
  const workspace = await getCurrentWorkspace();
  const [icp, recent, unscored] = await Promise.all([
    getActiveIcp(workspace.id),
    listRecentQualifications(workspace.id, 50),
    listLeads(workspace.id, leadListQuerySchema.parse({ score: "unscored", pageSize: "1" })),
  ]);
  const t = getThresholds();

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Target className="size-4 text-primary" aria-hidden /> Active ICP
            </CardTitle>
            <CardDescription>{icp ? icp.name : "None. Qualification is unavailable until a profile is active."}</CardDescription>
            <CardAction>
              <Button asChild variant="outline" size="sm">
                <Link href="/icp">{icp ? "Edit" : "Create ICP"}</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Score bands: High fit {t.high}–100 · Potential fit {t.potential}–{t.high - 1} · Low fit {t.low}–{t.potential - 1} · Poor fit 0–{t.low - 1}. These are
            configurable prioritization rules, not guarantees of buying intent.
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" aria-hidden /> Not yet scored
            </CardTitle>
            <CardDescription>{unscored.total === 1 ? "1 lead" : `${unscored.total} leads`} without an ICP score</CardDescription>
            <CardAction>
              <Button asChild variant="outline" size="sm">
                <Link href="/leads?score=unscored">View leads</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">Open a lead and click “Qualify lead”, or send it through the n8n qualification workflow in the Automation Center.</CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent qualifications</CardTitle>
          <CardDescription>Every run is kept, so a lead can appear more than once.</CardDescription>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <EmptyState icon={Sparkles} title="No qualifications yet" description="Results appear here after the first lead is qualified." className="py-8" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Lead</TableHead>
                  <TableHead className="text-right">Score</TableHead>
                  <TableHead>Fit</TableHead>
                  <TableHead>Missing info</TableHead>
                  <TableHead>Recommended action</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recent.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link href={`/leads/${r.leadId}`} className="font-medium hover:underline">
                        {r.leadName}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right">
                      <ScoreBadge score={r.score} />
                    </TableCell>
                    <TableCell>
                      <FitBadge category={r.category} />
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{r.missingInformation.length || "None"}</TableCell>
                    <TableCell className="max-w-80 truncate text-muted-foreground" title={r.recommendedAction}>
                      {r.recommendedAction}
                    </TableCell>
                    <TableCell>
                      <ProviderBadge provider={r.provider} model={r.model} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <LocalTime date={r.createdAt} relative />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
