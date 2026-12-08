import Link from "next/link";
import { FileUp, SearchX, Users } from "lucide-react";

import { OwnerOnly, ReadOnlyHint } from "@/components/auth/owner-context";
import { LeadActions } from "@/components/leads/lead-actions";
import { AddLeadButton } from "@/components/leads/add-lead-button";
import { FitBadge, LeadStatusBadge, ScoreBadge } from "@/components/shared/badges";
import { EmptyState } from "@/components/shared/empty-state";
import { ListToolbar } from "@/components/shared/list-toolbar";
import { LocalTime } from "@/components/shared/local-time";
import { Pagination } from "@/components/shared/pagination";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { leadDisplayName } from "@/lib/display";
import { LEAD_SORTS, LEAD_STATUSES, SCORE_FILTERS, leadSourceLabels, leadStatusLabels, scoreFilterLabels, type LeadSort } from "@/lib/domain";
import { leadListQuerySchema } from "@/lib/validation/leads";
import { listCompanyOptions } from "@/server/companies";
import { listLeads } from "@/server/leads";
import { getCurrentWorkspace } from "@/server/workspace";

const sortLabels: Record<LeadSort, string> = {
  created_desc: "Newest first",
  created_asc: "Oldest first",
  score_desc: "Highest score",
  score_asc: "Lowest score",
};

/** Server Component: reads the URL query, queries the DB, renders toolbar + table. */
export async function LeadsView({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const query = leadListQuerySchema.parse(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
  const workspace = await getCurrentWorkspace();
  const [result, companies] = await Promise.all([listLeads(workspace.id, query), listCompanyOptions(workspace.id)]);

  const filtered = !!query.search || !!query.status || query.score !== "any";
  const toolbar = (
    <ListToolbar
      basePath="/leads"
      search={query.search ?? ""}
      searchPlaceholder="Search name, email or company…"
      filters={[
        {
          name: "status",
          label: "Status",
          value: query.status ?? "all",
          defaultValue: "all",
          options: [{ value: "all", label: "All statuses" }, ...LEAD_STATUSES.map((s) => ({ value: s, label: leadStatusLabels[s] }))],
        },
        {
          name: "score",
          label: "ICP score",
          value: query.score,
          defaultValue: "any",
          options: SCORE_FILTERS.map((s) => ({ value: s, label: scoreFilterLabels[s] })),
        },
        {
          name: "sort",
          label: "Sort",
          value: query.sort,
          defaultValue: "created_desc",
          options: LEAD_SORTS.map((s) => ({ value: s, label: sortLabels[s] })),
        },
      ]}
    />
  );

  if (result.total === 0 && !filtered) {
    return (
      <EmptyState
        icon={Users}
        title="No leads yet"
        description="Add your first prospect manually or import a CSV exported from your CRM, Apollo or a spreadsheet."
        action={
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <Link href="/leads/import">
                <FileUp aria-hidden /> Import CSV
              </Link>
            </Button>
            <OwnerOnly fallback={<ReadOnlyHint />}>
              <AddLeadButton companies={companies} />
            </OwnerOnly>
          </div>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {toolbar}
      {result.items.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No leads match these filters"
          description={result.total > 0 ? "This page is past the last result." : "Try a different search term or clear the filters."}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/leads">Clear filters</Link>
            </Button>
          }
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Lead</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">ICP score</TableHead>
                <TableHead>Fit</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.items.map((lead) => {
                const name = leadDisplayName(lead);
                return (
                  <TableRow key={lead.id}>
                    <TableCell className="max-w-72">
                      <Link href={`/leads/${lead.id}`} className="block truncate font-medium hover:underline">
                        {name}
                      </Link>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[lead.jobTitle, lead.email && name !== lead.email ? lead.email : null].filter(Boolean).join(" · ") || "No title or email"}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-48 truncate">
                      {lead.company ? (
                        <Link href={`/companies/${lead.company.id}`} className="hover:underline">
                          {lead.company.name}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">No company</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <LeadStatusBadge status={lead.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <ScoreBadge score={lead.icpScore} />
                    </TableCell>
                    <TableCell>
                      <FitBadge category={lead.fitCategory} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{leadSourceLabels[lead.source]}</TableCell>
                    <TableCell className="text-muted-foreground">
                      <LocalTime date={lead.createdAt} relative />
                    </TableCell>
                    <TableCell>
                      <OwnerOnly>
                        <LeadActions lead={lead} name={name} companies={companies} layout="menu" />
                      </OwnerOnly>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <Pagination
        page={query.page}
        pageSize={query.pageSize}
        total={result.total}
        basePath="/leads"
        query={{ search: query.search, status: query.status, score: query.score === "any" ? undefined : query.score, sort: query.sort === "created_desc" ? undefined : query.sort }}
      />
    </div>
  );
}
