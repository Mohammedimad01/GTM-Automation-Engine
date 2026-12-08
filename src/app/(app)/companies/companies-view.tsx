import Link from "next/link";
import { Building2, SearchX } from "lucide-react";

import { OwnerOnly } from "@/components/auth/owner-context";
import { CompanyActions } from "@/components/companies/company-actions";
import { EmptyState } from "@/components/shared/empty-state";
import { ListToolbar } from "@/components/shared/list-toolbar";
import { LocalTime } from "@/components/shared/local-time";
import { Pagination } from "@/components/shared/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { COMPANY_SORTS, type CompanySort } from "@/lib/domain";
import { formatNumber } from "@/lib/format";
import { companyListQuerySchema } from "@/lib/validation/companies";
import { listCompanies, listIndustries } from "@/server/companies";
import { getCurrentWorkspace } from "@/server/workspace";

const sortLabels: Record<CompanySort, string> = { name_asc: "Name A–Z", created_desc: "Newest first", leads_desc: "Most leads" };

export async function CompaniesView({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const query = companyListQuerySchema.parse(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
  const workspace = await getCurrentWorkspace();
  const [result, industries] = await Promise.all([listCompanies(workspace.id, query), listIndustries(workspace.id)]);
  const filtered = !!query.search || !!query.industry;

  if (result.total === 0 && !filtered) {
    return (
      <EmptyState
        icon={Building2}
        title="No companies yet"
        description="Add the accounts you sell to. Companies are also created automatically when you import leads from a CSV with a company column."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ListToolbar
        basePath="/companies"
        search={query.search ?? ""}
        searchPlaceholder="Search company name or domain…"
        filters={[
          {
            name: "industry",
            label: "Industry",
            value: query.industry ?? "all",
            defaultValue: "all",
            options: [
              { value: "all", label: "All industries" },
              ...industries.map((i) => ({ value: i, label: i })),
              // Keep a URL-provided value selectable even if no company uses it anymore.
              ...(query.industry && !industries.some((i) => i.toLowerCase() === query.industry!.toLowerCase()) ? [{ value: query.industry, label: query.industry }] : []),
            ],
          },
          { name: "sort", label: "Sort", value: query.sort, defaultValue: "name_asc", options: COMPANY_SORTS.map((s) => ({ value: s, label: sortLabels[s] })) },
        ]}
      />
      {result.items.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No companies match these filters"
          description="Try a different search term or clear the filters."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/companies">Clear filters</Link>
            </Button>
          }
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Company</TableHead>
                <TableHead>Industry</TableHead>
                <TableHead className="text-right">Employees</TableHead>
                <TableHead>Location</TableHead>
                <TableHead className="text-right">Leads</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.items.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="max-w-72">
                    <Link href={`/companies/${c.id}`} className="block truncate font-medium hover:underline">
                      {c.name}
                    </Link>
                    <span className="block truncate text-xs text-muted-foreground">{c.domain ?? "No domain"}</span>
                  </TableCell>
                  <TableCell>{c.industry ? <Badge variant="secondary">{c.industry}</Badge> : <span className="text-muted-foreground">Not set</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.employeeCount !== null ? formatNumber(c.employeeCount) : <span className="text-muted-foreground">Not set</span>}</TableCell>
                  <TableCell className="text-muted-foreground">{[c.city, c.country].filter(Boolean).join(", ") || "Not set"}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.leadCount}</TableCell>
                  <TableCell className="text-muted-foreground">
                    <LocalTime date={c.createdAt} relative />
                  </TableCell>
                  <TableCell>
                    <OwnerOnly>
                      <CompanyActions company={c} layout="menu" />
                    </OwnerOnly>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pagination
        page={query.page}
        pageSize={query.pageSize}
        total={result.total}
        basePath="/companies"
        query={{ search: query.search, industry: query.industry, sort: query.sort === "name_asc" ? undefined : query.sort }}
      />
    </div>
  );
}
