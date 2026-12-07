import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Database, ExternalLink, Globe, MapPin, Users } from "lucide-react";
import { z } from "zod";

import { CompanyActions } from "@/components/companies/company-actions";
import { AddLeadButton } from "@/components/leads/add-lead-button";
import { ActivityList } from "@/components/shared/activity-list";
import { FitBadge, LeadStatusBadge, ScoreBadge } from "@/components/shared/badges";
import { EmptyState } from "@/components/shared/empty-state";
import { LocalTime } from "@/components/shared/local-time";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { leadDisplayName } from "@/lib/display";
import { formatNumber } from "@/lib/format";
import { leadListQuerySchema } from "@/lib/validation/leads";
import { listActivities } from "@/server/activities";
import { getCompany, listCompanyOptions, listEnrichments } from "@/server/companies";
import { listLeads } from "@/server/leads";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "Company" };

const LEADS_SHOWN = 50;

export default function CompanyPage({ params }: PageProps<"/companies/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/companies" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Companies
      </Link>
      <Suspense
        fallback={
          <div className="flex flex-col gap-4" aria-busy="true">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-40" />
            <Skeleton className="h-64" />
          </div>
        }
      >
        <CompanyProfile params={params} />
      </Suspense>
    </div>
  );
}

async function CompanyProfile({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const workspace = await getCurrentWorkspace();
  const company = await getCompany(workspace.id, id);
  if (!company) notFound();

  const [companyLeads, enrichments, activity, companyOptions] = await Promise.all([
    listLeads(workspace.id, leadListQuerySchema.parse({ companyId: id, pageSize: String(LEADS_SHOWN), sort: "score_desc" })),
    listEnrichments(workspace.id, id),
    listActivities(workspace.id, { companyId: id, limit: 15 }),
    listCompanyOptions(workspace.id),
  ]);
  const location = [company.city, company.country].filter(Boolean).join(", ");

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{company.name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {company.domain ? <span>{company.domain}</span> : <span>No domain</span>}
            {company.industry ? <Badge variant="secondary">{company.industry}</Badge> : null}
          </div>
        </div>
        <CompanyActions company={company} layout="buttons" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>About</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Fact icon={Users} label="Employees" value={company.employeeCount !== null ? formatNumber(company.employeeCount) : null} />
              <Fact icon={MapPin} label="Location" value={location || null} />
              <Fact
                icon={Globe}
                label="Website"
                value={
                  company.website ? (
                    <a href={company.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all hover:underline">
                      {company.website.replace(/^https?:\/\//, "")} <ExternalLink className="size-3" aria-hidden />
                    </a>
                  ) : null
                }
              />
            </dl>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Description</p>
              <p className="whitespace-pre-wrap text-sm">{company.description ?? <span className="text-muted-foreground">No description.</span>}</p>
            </div>
            {company.linkedinUrl ? (
              <a href={company.linkedinUrl} target="_blank" rel="noopener noreferrer" className="w-fit text-sm text-primary hover:underline">
                LinkedIn profile
              </a>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="size-4 text-primary" aria-hidden /> Enrichment history
            </CardTitle>
            <CardDescription>
              {company.lastEnrichedAt ? (
                <>
                  Last enriched <LocalTime date={company.lastEnrichedAt} relative />
                </>
              ) : (
                "Never enriched"
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {enrichments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No enrichment runs yet. Clay enrichment is connected in Phase 6; every run will be listed here.</p>
            ) : (
              <ol className="flex flex-col gap-3">
                {enrichments.map((run) => (
                  <li key={run.id} className="flex flex-col gap-1 border-b pb-3 text-sm last:border-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium capitalize">{run.provider.replace("_", " ")}</span>
                      <Badge variant={run.status === "succeeded" ? "success" : run.status === "failed" ? "destructive" : "secondary"}>{run.status}</Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      <LocalTime date={run.createdAt} relative />
                      {run.fieldsUpdated.length > 0 ? ` · updated ${run.fieldsUpdated.join(", ")}` : ""}
                    </span>
                    {run.errorMessage ? <span className="text-xs text-destructive">{run.errorMessage}</span> : null}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Leads ({company.leadCount})</CardTitle>
          <CardDescription>People at {company.name}, highest ICP score first.</CardDescription>
          <CardAction>
            <AddLeadButton companies={companyOptions} defaultCompanyId={company.id} variant="outline" />
          </CardAction>
        </CardHeader>
        <CardContent>
          {companyLeads.items.length === 0 ? (
            <EmptyState icon={Users} title="No leads at this company" description="Add a lead and link it to this company, or import a CSV." className="py-8" />
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Lead</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">ICP score</TableHead>
                    <TableHead>Fit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {companyLeads.items.map((lead) => (
                    <TableRow key={lead.id}>
                      <TableCell>
                        <Link href={`/leads/${lead.id}`} className="font-medium hover:underline">
                          {leadDisplayName(lead)}
                        </Link>
                        {lead.email ? <span className="block text-xs text-muted-foreground">{lead.email}</span> : null}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{lead.jobTitle ?? "—"}</TableCell>
                      <TableCell>
                        <LeadStatusBadge status={lead.status} />
                      </TableCell>
                      <TableCell className="text-right">
                        <ScoreBadge score={lead.icpScore} />
                      </TableCell>
                      <TableCell>
                        <FitBadge category={lead.fitCategory} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {companyLeads.total > LEADS_SHOWN ? (
                <p className="pt-3 text-xs text-muted-foreground">Showing the top {LEADS_SHOWN} of {companyLeads.total} leads.</p>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <ActivityList items={activity} />
        </CardContent>
      </Card>
    </>
  );
}

function Fact({ label, value, icon: Icon }: { label: string; value: React.ReactNode; icon: typeof Users }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </dt>
      <dd className="text-sm">{value ?? <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}
