import "server-only";

import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { companies, companyEnrichments, workspaces } from "@/db/schema";
import {
  CLAY_COMPANY_CREDIT_ESTIMATE,
  CLAY_COMPANY_INPUT,
  DEFAULT_CLAY_ENRICH_COMPANY_ROUTINE,
  mapClayCompany,
  missingCompanyData,
  planEnrichment,
  unwrapClayResult,
  type ClayCompanyFacts,
  type EnrichableCompanyField,
  type MappedClayCompany,
} from "@/lib/clay";
import { getServerEnv } from "@/lib/env";
import { normalizeDomain } from "@/lib/normalize";
import { redactSecrets } from "@/lib/redact";

import { ClayError, createClayClient, type ClayClient } from "./client";

/** A pending/running enrichment older than this is treated as abandoned (so a company is never locked forever). */
export const ENRICHMENT_IN_FLIGHT_TTL_MINUTES = 15;
/** Bulk enrichment skips companies Clay already enriched successfully within this many days. */
export const RECENTLY_ENRICHED_DAYS = 30;

export type EnrichmentSource = "manual" | "bulk" | "qualification";

export type EnrichmentPayload = {
  routineId: string;
  routineRunId?: string | null;
  identifier: string;
  overwrite: boolean;
  source: EnrichmentSource;
  /** Observed workspace credit balance around the Clay run (balance reads are free). */
  credits?: {
    balanceBefore: number | null;
    balanceAfter?: number | null;
    runDelta?: number | null;
    itemsInRun: number;
    perCompany?: number | null;
    estimatedPerCompany: number;
  };
  result?: Record<string, unknown> | null;
  mapped?: MappedClayCompany;
  plan?: {
    filled: EnrichableCompanyField[];
    kept: EnrichableCompanyField[];
    overwritten: EnrichableCompanyField[];
  };
};

export type CompanyEnrichment = Omit<typeof companyEnrichments.$inferSelect, "payload"> & { payload: EnrichmentPayload | null };

type CompanyRow = typeof companies.$inferSelect;

/** Best identifier for Clay's Enrich Company: LinkedIn URL (most accurate), then domain, then website domain. */
export function companyIdentifier(c: Pick<CompanyRow, "linkedinUrl" | "domain" | "website">): string | null {
  if (c.linkedinUrl && /linkedin\.com\/company\//i.test(c.linkedinUrl)) return c.linkedinUrl;
  if (c.domain) return c.domain;
  return c.website ? normalizeDomain(c.website) : null;
}

function routineId() {
  return getServerEnv().CLAY_ENRICH_COMPANY_ROUTINE_ID ?? DEFAULT_CLAY_ENRICH_COMPANY_ROUTINE;
}

export type StartResult = {
  routineRunId: string | null;
  started: { companyId: string; enrichmentId: string }[];
  skipped: { companyId: string; reason: string }[];
};

/**
 * Start a Clay "Enrich Company" run for 1–100 companies of ONE workspace.
 * Each company is claimed atomically first (transactional advisory lock +
 * "no enrichment already in flight"), so concurrent requests never enrich the
 * same company twice or spend credits twice.
 */
export async function startCompanyEnrichment(
  workspaceId: string,
  companyIds: string[],
  opts: { overwrite?: boolean; source: EnrichmentSource; client?: ClayClient },
): Promise<StartResult> {
  const unique = [...new Set(companyIds)].slice(0, 100);
  const db = getDb();
  const rows = unique.length
    ? await db
        .select()
        .from(companies)
        .where(and(eq(companies.workspaceId, workspaceId), inArray(companies.id, unique)))
    : [];
  const skipped: StartResult["skipped"] = unique
    .filter((id) => !rows.some((r) => r.id === id))
    .map((companyId) => ({
      companyId,
      reason: "Company not found in this workspace",
    }));

  const candidates: {
    company: CompanyRow;
    identifier: string;
    enrichmentId: string;
  }[] = [];
  for (const company of rows) {
    const identifier = companyIdentifier(company);
    if (!identifier)
      skipped.push({
        companyId: company.id,
        reason: "No domain, website or LinkedIn URL to identify the company",
      });
    else candidates.push({ company, identifier, enrichmentId: uuidv7() });
  }
  if (!candidates.length) return { routineRunId: null, started: [], skipped };

  const client = opts.client ?? createClayClient();
  const routine = routineId();
  const overwrite = !!opts.overwrite;

  // Claim all candidates in ONE transaction. Locks are taken in a stable order to avoid deadlocks.
  candidates.sort((a, b) => a.company.id.localeCompare(b.company.id));
  const statements = candidates.flatMap((c) => {
    const payload: EnrichmentPayload = {
      routineId: routine,
      identifier: c.identifier,
      overwrite,
      source: opts.source,
    };
    return [
      db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`clay-enrich:${c.company.id}`}, 0))`),
      db.execute(sql`
        insert into company_enrichments (id, company_id, provider, status, fields_updated, payload)
        select ${c.enrichmentId}, ${c.company.id}, 'clay', 'pending', '{}'::text[], ${JSON.stringify(payload)}::jsonb
        where exists (select 1 from companies where id = ${c.company.id} and workspace_id = ${workspaceId})
          and not exists (
            select 1 from company_enrichments
            where company_id = ${c.company.id} and provider = 'clay' and status in ('pending', 'running')
              and created_at > now() - make_interval(mins => ${ENRICHMENT_IN_FLIGHT_TTL_MINUTES})
          )
        returning id`),
    ];
  });
  const results = await db.batch(statements as [ReturnType<typeof db.execute>, ...ReturnType<typeof db.execute>[]]);
  const claimed = candidates.filter((_, i) => (results[i * 2 + 1] as { rows: unknown[] }).rows.length > 0);
  for (const c of candidates)
    if (!claimed.includes(c))
      skipped.push({
        companyId: c.company.id,
        reason: "An enrichment for this company is already in progress",
      });
  if (!claimed.length) return { routineRunId: null, started: [], skipped };

  const balanceBefore = await client
    .creditBalance()
    .then((b) => b.balance)
    .catch(() => null);
  let routineRunId: string;
  try {
    routineRunId = await client.startRun(
      routine,
      claimed.map((c) => ({
        id: c.enrichmentId,
        inputs: { [CLAY_COMPANY_INPUT]: c.identifier },
      })),
    );
  } catch (error) {
    const message = error instanceof Error ? redactSecrets(error.message) : "Clay request failed";
    await db
      .update(companyEnrichments)
      .set({ status: "failed", errorMessage: message.slice(0, 1000) })
      .where(
        inArray(
          companyEnrichments.id,
          claimed.map((c) => c.enrichmentId),
        ),
      );
    throw error;
  }

  await db
    .update(companyEnrichments)
    .set({
      status: "running",
      payload: sql`${companyEnrichments.payload} || ${JSON.stringify({
        routineRunId,
        credits: {
          balanceBefore,
          itemsInRun: claimed.length,
          estimatedPerCompany: CLAY_COMPANY_CREDIT_ESTIMATE,
        },
      })}::jsonb`,
    })
    .where(
      inArray(
        companyEnrichments.id,
        claimed.map((c) => c.enrichmentId),
      ),
    );

  return {
    routineRunId,
    started: claimed.map((c) => ({
      companyId: c.company.id,
      enrichmentId: c.enrichmentId,
    })),
    skipped,
  };
}

const fieldLabels: Record<EnrichableCompanyField, string> = {
  domain: "domain",
  website: "website",
  industry: "industry",
  employeeCount: "employee count",
  city: "city",
  country: "country",
  description: "description",
  linkedinUrl: "LinkedIn URL",
};

export type FinalizeResult = {
  done: boolean;
  finished: number;
  total: number;
  succeeded: number;
  failed: number;
};

/**
 * Collect a Clay run's results and apply them. Idempotent and safe to call
 * from several places (after() hook, UI polling, page loads): each enrichment
 * row is applied exactly once under a per-row transactional lock.
 */
export async function finalizeClayRun(workspaceId: string, routineRunId: string, client?: ClayClient): Promise<FinalizeResult> {
  const db = getDb();
  const rows = await db
    .select({ enrichment: companyEnrichments, company: companies })
    .from(companyEnrichments)
    .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
    .where(and(eq(companies.workspaceId, workspaceId), sql`${companyEnrichments.payload} ->> 'routineRunId' = ${routineRunId}`));
  const open = rows.filter((r) => r.enrichment.status === "pending" || r.enrichment.status === "running");
  if (!open.length) {
    return {
      done: true,
      finished: rows.length,
      total: rows.length,
      succeeded: rows.filter((r) => r.enrichment.status === "succeeded").length,
      failed: rows.filter((r) => r.enrichment.status === "failed").length,
    };
  }

  const clay = client ?? createClayClient();
  const results = await clay.getResults(routineRunId);
  if (results.status === "in_progress")
    return {
      done: false,
      finished: results.finished,
      total: results.total,
      succeeded: 0,
      failed: 0,
    };

  const balanceAfter = await clay
    .creditBalance()
    .then((b) => b.balance)
    .catch(() => null);
  let succeeded = 0;
  let failed = 0;

  for (const { enrichment, company } of open) {
    const payload = (enrichment.payload ?? {}) as EnrichmentPayload;
    const before = payload.credits?.balanceBefore ?? null;
    const runDelta = before !== null && balanceAfter !== null ? Math.max(0, Math.round((before - balanceAfter) * 100) / 100) : null;
    const credits = {
      ...payload.credits,
      balanceAfter,
      runDelta,
      itemsInRun: open.length,
      perCompany: runDelta !== null ? Math.round((runDelta / Math.max(1, rows.length)) * 100) / 100 : null,
      estimatedPerCompany: CLAY_COMPANY_CREDIT_ESTIMATE,
    };
    const item = results.data.find((d) => d.id === enrichment.id);
    const lock = db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`clay-enrich-row:${enrichment.id}`}, 0))`);
    const stillOpen = sql`exists (select 1 from company_enrichments where id = ${enrichment.id} and status in ('pending', 'running'))`;

    if (!item || item.status !== "complete") {
      failed++;
      const reason = !item ? "Clay returned no result for this company" : `Clay could not enrich this company: ${item.error?.message ?? item.status}`;
      await db.batch([
        lock,
        db
          .update(companyEnrichments)
          .set({
            status: "failed",
            errorMessage: redactSecrets(reason).slice(0, 1000),
            payload: sql`${companyEnrichments.payload} || ${JSON.stringify({ credits })}::jsonb`,
          })
          .where(and(eq(companyEnrichments.id, enrichment.id), inArray(companyEnrichments.status, ["pending", "running"]))),
      ]);
      continue;
    }

    const mapped = mapClayCompany(item.result);
    // Never fill a domain that another company in the workspace already uses (unique per workspace).
    if (mapped.fields.domain && mapped.fields.domain !== company.domain?.toLowerCase()) {
      const [clash] = await db
        .select({ id: companies.id })
        .from(companies)
        .where(and(eq(companies.workspaceId, workspaceId), sql`lower(${companies.domain}) = ${mapped.fields.domain}`, ne(companies.id, company.id)))
        .limit(1);
      if (clash) {
        mapped.warnings.push(`Domain ${mapped.fields.domain} already belongs to another company; not applied`);
        delete mapped.fields.domain;
      }
    }
    const plan = planEnrichment(company, mapped.fields, payload.overwrite);
    const changed = [...plan.filled, ...plan.overwritten];
    succeeded++;

    const summary = changed.length ? `filled ${changed.map((f) => fieldLabels[f]).join(", ")}` : "no empty fields to fill";
    const keptNote = plan.kept.length ? `; kept ${plan.kept.length} existing value${plan.kept.length === 1 ? "" : "s"}` : "";
    await db.batch([
      lock,
      db
        .update(companies)
        .set({ ...plan.changes, lastEnrichedAt: new Date() })
        .where(and(eq(companies.id, company.id), eq(companies.workspaceId, workspaceId), stillOpen)),
      db.execute(sql`
        insert into activities (id, workspace_id, company_id, type, description, metadata)
        select ${uuidv7()}, ${workspaceId}, ${company.id}, 'company_enriched',
               ${`Company "${company.name}" enriched with Clay: ${summary}${keptNote}`},
               ${JSON.stringify({ enrichmentId: enrichment.id, routineRunId, filled: plan.filled, kept: plan.kept, overwritten: plan.overwritten, credits, source: payload.source })}::jsonb
        where ${stillOpen}`),
      db
        .update(companyEnrichments)
        .set({
          status: "succeeded",
          fieldsUpdated: changed,
          errorMessage: null,
          payload: sql`${companyEnrichments.payload} || ${JSON.stringify({ result: unwrapClayResult(item.result), mapped, plan: { filled: plan.filled, kept: plan.kept, overwritten: plan.overwritten }, credits })}::jsonb`,
        })
        .where(and(eq(companyEnrichments.id, enrichment.id), inArray(companyEnrichments.status, ["pending", "running"]))),
    ]);
  }
  return {
    done: true,
    finished: results.finished,
    total: results.total,
    succeeded,
    failed,
  };
}

/** Start + wait (single company or qualification). Returns the final enrichment row. */
export async function enrichCompanyNow(
  workspaceId: string,
  companyId: string,
  opts: {
    overwrite?: boolean;
    source: EnrichmentSource;
    client?: ClayClient;
    timeoutMs?: number;
    pollIntervalMs?: number;
  },
): Promise<{
  enrichment: CompanyEnrichment | null;
  skippedReason: string | null;
}> {
  const client = opts.client ?? createClayClient();
  const start = await startCompanyEnrichment(workspaceId, [companyId], {
    ...opts,
    client,
  });
  let runId = start.routineRunId;
  if (!runId) {
    // Already in progress (e.g. a bulk run): wait for that run instead of starting another.
    const inflight = await latestEnrichment(workspaceId, companyId);
    runId = inflight && (inflight.status === "running" || inflight.status === "pending") ? (inflight.payload?.routineRunId ?? null) : null;
    if (!runId)
      return {
        enrichment: null,
        skippedReason: start.skipped[0]?.reason ?? "Enrichment not started",
      };
  }
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  let result = await finalizeClayRun(workspaceId, runId, client);
  while (!result.done && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, opts.pollIntervalMs ?? 2500));
    result = await finalizeClayRun(workspaceId, runId, client);
  }
  const latest = await latestEnrichment(workspaceId, companyId);
  return {
    enrichment: latest,
    skippedReason: result.done ? null : "Clay is still processing; results will appear shortly",
  };
}

export async function listCompanyEnrichments(workspaceId: string, companyId: string, limit = 20): Promise<CompanyEnrichment[]> {
  const rows = await getDb()
    .select({ e: companyEnrichments })
    .from(companyEnrichments)
    .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
    .where(and(eq(companyEnrichments.companyId, companyId), eq(companies.workspaceId, workspaceId)))
    .orderBy(desc(companyEnrichments.createdAt))
    .limit(limit);
  return rows.map((r) => r.e as CompanyEnrichment);
}

export async function latestEnrichment(workspaceId: string, companyId: string): Promise<CompanyEnrichment | null> {
  const [row] = await listCompanyEnrichments(workspaceId, companyId, 1);
  return row ?? null;
}

/** Clay facts (revenue range, funding, business type…) from the latest successful enrichment, for the AI as third-party data. */
export async function latestClayFacts(workspaceId: string, companyId: string): Promise<(ClayCompanyFacts & { enrichedAt: string }) | null> {
  const [row] = await getDb()
    .select({ e: companyEnrichments })
    .from(companyEnrichments)
    .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
    .where(
      and(
        eq(companyEnrichments.companyId, companyId),
        eq(companies.workspaceId, workspaceId),
        eq(companyEnrichments.provider, "clay"),
        eq(companyEnrichments.status, "succeeded"),
      ),
    )
    .orderBy(desc(companyEnrichments.createdAt))
    .limit(1);
  const facts = (row?.e.payload as EnrichmentPayload | null)?.mapped?.facts;
  return facts ? { ...facts, enrichedAt: row!.e.createdAt.toISOString() } : null;
}

/** Finalize any runs still open for the workspace (called when history views load). */
export async function refreshOpenEnrichments(workspaceId: string, client?: ClayClient): Promise<void> {
  const open = await getDb()
    .selectDistinct({
      runId: sql<string>`${companyEnrichments.payload} ->> 'routineRunId'`,
    })
    .from(companyEnrichments)
    .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
    .where(and(eq(companies.workspaceId, workspaceId), eq(companyEnrichments.status, "running")));
  for (const { runId } of open) {
    if (!runId) continue;
    try {
      await finalizeClayRun(workspaceId, runId, client);
    } catch (error) {
      if (!(error instanceof ClayError)) throw error;
    }
  }
  // Abandoned claims (never got a run id, or Clay never finished) are closed out.
  await getDb()
    .update(companyEnrichments)
    .set({
      status: "failed",
      errorMessage: `Timed out: no result within ${ENRICHMENT_IN_FLIGHT_TTL_MINUTES} minutes`,
    })
    .where(
      and(
        inArray(companyEnrichments.status, ["pending", "running"]),
        sql`${companyEnrichments.createdAt} < now() - make_interval(mins => ${ENRICHMENT_IN_FLIGHT_TTL_MINUTES})`,
        inArray(companyEnrichments.companyId, getDb().select({ id: companies.id }).from(companies).where(eq(companies.workspaceId, workspaceId))),
      ),
    );
}

/** Companies missing key data that Clay could fill (have an identifier, not being enriched now, not enriched in the last 30 days). */
export async function listIncompleteCompanies(workspaceId: string, limit = 100): Promise<{ id: string; name: string; missing: string[] }[]> {
  const rows = await getDb()
    .select()
    .from(companies)
    .where(
      and(
        eq(companies.workspaceId, workspaceId),
        sql`(${companies.industry} is null or ${companies.employeeCount} is null or (${companies.country} is null and ${companies.city} is null) or ${companies.description} is null)`,
        sql`(${companies.domain} is not null or ${companies.website} is not null or ${companies.linkedinUrl} ilike '%linkedin.com/company/%')`,
        sql`not exists (select 1 from company_enrichments e where e.company_id = ${companies.id} and e.provider = 'clay' and e.status in ('pending', 'running') and e.created_at > now() - make_interval(mins => ${ENRICHMENT_IN_FLIGHT_TTL_MINUTES}))`,
        // Clay already answered recently and still left gaps: re-running would likely spend credits for nothing.
        // (A manual run from the company profile is still possible.)
        sql`not exists (select 1 from company_enrichments e where e.company_id = ${companies.id} and e.provider = 'clay' and e.status = 'succeeded' and e.created_at > now() - make_interval(days => ${RECENTLY_ENRICHED_DAYS}))`,
      ),
    )
    .orderBy(desc(companies.createdAt))
    .limit(Math.min(limit, 100));
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    missing: missingCompanyData(c),
  }));
}

export type ClayUsageSummary = {
  runs: number;
  succeeded: number;
  failed: number;
  inProgress: number;
  creditsObserved: number;
  recent: (CompanyEnrichment & { companyName: string })[];
};

/** Enrichment history + observed credit usage for Settings. */
export async function clayUsageSummary(workspaceId: string): Promise<ClayUsageSummary> {
  const db = getDb();
  const [stats] = await db
    .select({
      runs: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${companyEnrichments.status} = 'succeeded')::int`,
      failed: sql<number>`count(*) filter (where ${companyEnrichments.status} = 'failed')::int`,
      inProgress: sql<number>`count(*) filter (where ${companyEnrichments.status} in ('pending', 'running'))::int`,
      // Sum each run's observed delta once (rows of the same run share it).
      creditsObserved: sql<number>`coalesce((select sum(d) from (select distinct on (e.payload ->> 'routineRunId') (e.payload -> 'credits' ->> 'runDelta')::numeric as d
          from company_enrichments e join companies c on c.id = e.company_id
          where c.workspace_id = ${workspaceId} and e.provider = 'clay' and e.payload -> 'credits' ->> 'runDelta' is not null) runs), 0)::float`,
    })
    .from(companyEnrichments)
    .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
    .where(and(eq(companies.workspaceId, workspaceId), eq(companyEnrichments.provider, "clay")));
  const recent = await db
    .select({ e: companyEnrichments, name: companies.name })
    .from(companyEnrichments)
    .innerJoin(companies, eq(companies.id, companyEnrichments.companyId))
    .innerJoin(workspaces, eq(workspaces.id, companies.workspaceId))
    .where(and(eq(companies.workspaceId, workspaceId), eq(companyEnrichments.provider, "clay")))
    .orderBy(desc(companyEnrichments.createdAt))
    .limit(15);
  return {
    ...stats,
    recent: recent.map((r) => ({
      ...(r.e as CompanyEnrichment),
      companyName: r.name,
    })),
  };
}

/** What happened to Clay enrichment before a qualification. Stored in the qualification's input snapshot. */
export type PreQualificationEnrichment =
  | { attempted: false; reason: string; missing: string[] }
  | {
      attempted: true;
      status: "succeeded" | "failed" | "in_progress";
      enrichmentId: string | null;
      fieldsUpdated: string[];
      missing: string[];
      error: string | null;
    };

type GateCompany = Pick<CompanyRow, "id" | "industry" | "employeeCount" | "country" | "city" | "description" | "domain" | "website" | "linkedinUrl">;

/** Decide (without spending anything) whether enriching before qualification is useful and possible. */
async function qualificationEnrichmentGate(workspaceId: string, company: GateCompany, icp: Parameters<typeof missingCompanyData>[1], hasClient = false) {
  const missing = missingCompanyData(company, icp);
  const skip = (skipReason: string) => ({ missing, skipReason });
  if (!missing.length) return skip("No ICP-relevant company data is missing");
  if (!hasClient && !getServerEnv().CLAY_API_KEY) return skip("Clay is not configured");
  if (!companyIdentifier(company)) return skip("The company has no domain, website or LinkedIn URL for Clay to look up");
  const latest = await latestEnrichment(workspaceId, company.id);
  if (latest?.provider === "clay" && latest.status === "succeeded" && Date.now() - latest.createdAt.getTime() < RECENTLY_ENRICHED_DAYS * 86_400_000) {
    return skip(`Clay already enriched this company on ${latest.createdAt.toISOString().slice(0, 10)} and did not have this data; not spending credits again`);
  }
  return { missing, skipReason: null };
}

/** For the Qualify UI: would enrichment run for this company, and why not? (Read-only.) */
export async function previewQualificationEnrichment(workspaceId: string, companyId: string, icp: Parameters<typeof missingCompanyData>[1]) {
  const [company] = await getDb()
    .select()
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)))
    .limit(1);
  if (!company) return null;
  return qualificationEnrichmentGate(workspaceId, company, icp);
}

/**
 * Enrich a lead's company before qualification, but ONLY when data the ICP needs is missing.
 * Never throws: on any failure qualification proceeds with the data it has, and the reason is returned.
 */
export async function enrichCompanyForQualification(
  workspaceId: string,
  company: GateCompany,
  icp: Parameters<typeof missingCompanyData>[1],
  opts: {
    client?: ClayClient;
    timeoutMs?: number;
    pollIntervalMs?: number;
  } = {},
): Promise<PreQualificationEnrichment> {
  const { missing, skipReason } = await qualificationEnrichmentGate(workspaceId, company, icp, !!opts.client);
  if (skipReason) return { attempted: false, reason: skipReason, missing };

  try {
    const out = await enrichCompanyNow(workspaceId, company.id, {
      source: "qualification",
      client: opts.client,
      timeoutMs: opts.timeoutMs ?? 45_000,
      pollIntervalMs: opts.pollIntervalMs,
    });
    const e = out.enrichment;
    if (!e)
      return {
        attempted: true,
        status: "failed",
        enrichmentId: null,
        fieldsUpdated: [],
        missing,
        error: out.skippedReason,
      };
    if (e.status === "succeeded")
      return {
        attempted: true,
        status: "succeeded",
        enrichmentId: e.id,
        fieldsUpdated: e.fieldsUpdated,
        missing,
        error: null,
      };
    if (e.status === "failed")
      return {
        attempted: true,
        status: "failed",
        enrichmentId: e.id,
        fieldsUpdated: [],
        missing,
        error: e.errorMessage,
      };
    return {
      attempted: true,
      status: "in_progress",
      enrichmentId: e.id,
      fieldsUpdated: [],
      missing,
      error: "Clay is still processing; qualified with the data available now",
    };
  } catch (error) {
    const message = error instanceof ClayError ? error.message : error instanceof Error ? redactSecrets(error.message) : "Unknown error";
    return {
      attempted: true,
      status: "failed",
      enrichmentId: null,
      fieldsUpdated: [],
      missing,
      error: message,
    };
  }
}
