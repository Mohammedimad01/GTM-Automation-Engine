import "server-only";

import { and, count, desc, eq, inArray, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { companies, leads } from "@/db/schema";
import { FIT_CATEGORIES, QUALIFIED_STATUSES, type FitCategory, type LeadSource } from "@/lib/domain";

import { listActivities, type ActivityItem } from "./activities";

export type Breakdown<K extends string = string> = { key: K; count: number }[];

export type DashboardMetrics = {
  totals: {
    leads: number;
    /** Status "qualified" or further down the funnel (contacted, engaged, meeting booked, won). */
    qualifiedLeads: number;
    highFitLeads: number;
    scoredLeads: number;
    /** null when no lead has been scored (never a made-up number). */
    averageIcpScore: number | null;
    companies: number;
  };
  /** Top industries by lead count; "__other__" groups the rest, "__unknown__" = no company or no industry. */
  leadsByIndustry: Breakdown;
  leadsBySource: Breakdown<LeadSource>;
  /** Every fit category (zero included) plus "unscored". */
  qualification: Breakdown<FitCategory | "unscored">;
  recentActivity: ActivityItem[];
  generatedAt: string;
};

const TOP_INDUSTRIES = 7;

/** All dashboard numbers, computed live in PostgreSQL for ONE workspace. */
export async function getDashboardMetrics(workspaceId: string): Promise<DashboardMetrics> {
  const db = getDb();
  const ws = eq(leads.workspaceId, workspaceId);
  const industry = sql<string>`coalesce(nullif(trim(${companies.industry}), ''), '__unknown__')`;

  const [[totals], [{ companyCount }], industries, sources, fits] = await db.batch([
    db
      .select({
        leads: count(),
        qualifiedLeads: count(sql`case when ${inArray(leads.status, [...QUALIFIED_STATUSES])} then 1 end`),
        highFitLeads: count(sql`case when ${leads.fitCategory} = 'high_fit' then 1 end`),
        scoredLeads: count(leads.icpScore),
        averageIcpScore: sql<string | null>`round(avg(${leads.icpScore}), 1)`,
      })
      .from(leads)
      .where(ws),
    db.select({ companyCount: count() }).from(companies).where(eq(companies.workspaceId, workspaceId)),
    db
      .select({ key: industry, count: count() })
      .from(leads)
      // Same-workspace join: a cross-workspace link can never leak another tenant's industry.
      .leftJoin(companies, and(eq(companies.id, leads.companyId), eq(companies.workspaceId, workspaceId)))
      .where(ws)
      .groupBy(industry)
      .orderBy(desc(count()), industry),
    db.select({ key: leads.source, count: count() }).from(leads).where(ws).groupBy(leads.source).orderBy(desc(count())),
    db.select({ key: leads.fitCategory, count: count() }).from(leads).where(ws).groupBy(leads.fitCategory),
  ]);

  const known = industries.filter((i) => i.key !== "__unknown__");
  const unknown = industries.find((i) => i.key === "__unknown__");
  const top = known.slice(0, TOP_INDUSTRIES);
  const otherCount = known.slice(TOP_INDUSTRIES).reduce((sum, i) => sum + i.count, 0);
  const leadsByIndustry: Breakdown = [
    ...top,
    ...(otherCount ? [{ key: "__other__", count: otherCount }] : []),
    ...(unknown ? [unknown] : []),
  ];

  const fitCounts = new Map(fits.map((f) => [f.key ?? "unscored", f.count]));
  const qualification = [...FIT_CATEGORIES, "unscored" as const].map((key) => ({ key, count: fitCounts.get(key) ?? 0 }));

  return {
    totals: {
      leads: totals.leads,
      qualifiedLeads: totals.qualifiedLeads,
      highFitLeads: totals.highFitLeads,
      scoredLeads: totals.scoredLeads,
      averageIcpScore: totals.averageIcpScore === null ? null : Number(totals.averageIcpScore),
      companies: companyCount,
    },
    leadsByIndustry,
    leadsBySource: sources,
    qualification,
    recentActivity: await listActivities(workspaceId, { limit: 8 }),
    generatedAt: new Date().toISOString(),
  };
}
