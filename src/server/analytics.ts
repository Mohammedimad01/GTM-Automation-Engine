import "server-only";

import { and, count, desc, eq, sql } from "drizzle-orm";

import { getDb } from "@/db";
import {
  companies,
  companyEnrichments,
  integrations,
  integrationSyncLogs,
  leads,
  outreachDrafts,
  qualificationResults,
  workflowExecutions,
  workflows,
} from "@/db/schema";

/**
 * Operational analytics for the Analytics page. Every number is a live aggregate over this
 * workspace's rows (no sampling, no estimates). Lead-level metrics come from getDashboardMetrics.
 */

export type StatusCounts = { succeeded: number; failed: number; inProgress: number };

export type AnalyticsMetrics = {
  qualification: { runs: number; leadsScored: number; byProvider: { key: string; count: number }[] };
  enrichment: StatusCounts & { companiesEnriched: number; fieldsFilled: number; creditsObserved: number };
  outreach: { total: number; byStatus: { key: string; count: number }[]; byChannel: { key: string; count: number }[] };
  crm: StatusCounts & { connected: boolean | null; contactsLinked: number; created: number; updated: number };
  workflows: { byWorkflow: ({ key: string; name: string } & StatusCounts)[] };
  leadsByWeek: { week: string; count: number }[];
};

const statusCounts = (status: unknown) => ({
  succeeded: count(sql`case when ${status} = 'succeeded' then 1 end`),
  failed: count(sql`case when ${status} = 'failed' then 1 end`),
  inProgress: count(sql`case when ${status} in ('pending', 'running') then 1 end`),
});

export async function getAnalyticsMetrics(workspaceId: string): Promise<AnalyticsMetrics> {
  const db = getDb();
  const [qualRuns, qualProviders, [enrich], [credits], drafts, draftChannels, [crmRow], [crmLogs], wf, weekly] = await Promise.all([
    db
      .select({ runs: count(), leadsScored: sql<number>`count(distinct ${qualificationResults.leadId})::int` })
      .from(qualificationResults)
      .innerJoin(leads, eq(leads.id, qualificationResults.leadId))
      .where(eq(leads.workspaceId, workspaceId)),
    db
      .select({ key: qualificationResults.provider, count: count() })
      .from(qualificationResults)
      .innerJoin(leads, eq(leads.id, qualificationResults.leadId))
      .where(eq(leads.workspaceId, workspaceId))
      .groupBy(qualificationResults.provider)
      .orderBy(desc(count())),
    db
      .select({
        ...statusCounts(companyEnrichments.status),
        companiesEnriched: sql<number>`count(distinct case when ${companyEnrichments.status} = 'succeeded' then ${companyEnrichments.companyId} end)::int`,
        fieldsFilled: sql<number>`coalesce(sum(cardinality(${companyEnrichments.fieldsUpdated})) filter (where ${companyEnrichments.status} = 'succeeded'), 0)::int`,
      })
      .from(companyEnrichments)
      .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
      .where(and(eq(companies.workspaceId, workspaceId), eq(companyEnrichments.provider, "clay"))),
    // Credits measured per Clay run (balance before/after); a bulk run is counted once.
    db
      .execute<{ credits: number }>(
        sql`
      select coalesce(sum(delta), 0)::float8 as credits from (
        select distinct on (e.payload->>'routineRunId') (e.payload->'credits'->>'runDelta')::numeric as delta
        from company_enrichments e join companies c on c.id = e.company_id
        where c.workspace_id = ${workspaceId} and e.provider = 'clay' and e.payload->'credits'->>'runDelta' is not null
      ) runs`,
      )
      .then((r) => r.rows),
    db
      .select({ key: outreachDrafts.status, count: count() })
      .from(outreachDrafts)
      .innerJoin(leads, eq(leads.id, outreachDrafts.leadId))
      .where(eq(leads.workspaceId, workspaceId))
      .groupBy(outreachDrafts.status),
    db
      .select({ key: outreachDrafts.channel, count: count() })
      .from(outreachDrafts)
      .innerJoin(leads, eq(leads.id, outreachDrafts.leadId))
      .where(eq(leads.workspaceId, workspaceId))
      .groupBy(outreachDrafts.channel),
    db
      .select({
        status: integrations.status,
        linked: sql<number>`(select count(*) from lead_external_links l where l.integration_id = "integrations"."id")::int`,
      })
      .from(integrations)
      .where(and(eq(integrations.workspaceId, workspaceId), eq(integrations.provider, "hubspot"))),
    db
      .select({
        ...statusCounts(integrationSyncLogs.status),
        created: count(sql`case when ${integrationSyncLogs.status} = 'succeeded' and ${integrationSyncLogs.operation} = 'create' then 1 end`),
        updated: count(sql`case when ${integrationSyncLogs.status} = 'succeeded' and ${integrationSyncLogs.operation} = 'update' then 1 end`),
      })
      .from(integrationSyncLogs)
      .innerJoin(integrations, eq(integrations.id, integrationSyncLogs.integrationId))
      .where(and(eq(integrations.workspaceId, workspaceId), eq(integrationSyncLogs.direction, "push"))),
    db
      .select({ key: workflows.key, name: workflows.name, ...statusCounts(workflowExecutions.status) })
      .from(workflows)
      .leftJoin(workflowExecutions, eq(workflowExecutions.workflowId, workflows.id))
      .where(eq(workflows.workspaceId, workspaceId))
      .groupBy(workflows.key, workflows.name)
      .orderBy(workflows.name),
    // Leads added per ISO week, last 8 weeks (weeks without leads are shown as 0).
    db
      .execute<{ week: string; count: number }>(
        sql`
      select to_char(w.week, 'YYYY-MM-DD') as week, count(l.id)::int as count
      from generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') as w(week)
      left join ${leads} l on l.workspace_id = ${workspaceId} and date_trunc('week', l.created_at) = w.week
      group by w.week order by w.week`,
      )
      .then((r) => r.rows),
  ]);

  return {
    qualification: { runs: qualRuns[0]?.runs ?? 0, leadsScored: qualRuns[0]?.leadsScored ?? 0, byProvider: qualProviders },
    enrichment: { ...enrich, creditsObserved: Number(credits?.credits ?? 0) },
    outreach: { total: drafts.reduce((s, d) => s + d.count, 0), byStatus: drafts, byChannel: draftChannels },
    crm: { connected: crmRow ? crmRow.status === "connected" : null, contactsLinked: crmRow?.linked ?? 0, ...crmLogs },
    workflows: { byWorkflow: wf },
    leadsByWeek: weekly.map((w) => ({ week: w.week, count: Number(w.count) })),
  };
}
