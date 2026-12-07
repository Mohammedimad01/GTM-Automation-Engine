import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { activities, leads } from "@/db/schema";
import { CLAY_PERSON_INPUTS, DEFAULT_CLAY_ENRICH_PERSON_ROUTINE, mapClayPerson, planLeadEnrichment, type EnrichableLeadField } from "@/lib/clay";
import { leadDisplayName } from "@/lib/display";
import { getServerEnv } from "@/lib/env";
import { redactSecrets } from "@/lib/redact";

import { NotFoundError, ValidationError } from "../errors";
import { ClayError, createClayClient, type ClayClient } from "./client";
import { ENRICHMENT_IN_FLIGHT_TTL_MINUTES } from "./enrichment";

/*
 * Optional person enrichment (Clay "Enrich Person") for ONE lead.
 *
 * No new table: each run is two activity entries on the lead (type lead_updated):
 *   started  → metadata.clay = "person_enrichment_started"  (the claim; gets the run id once Clay accepts it)
 *   finished → metadata.clay = "person_enrichment_finished" (claimId, status, fields filled, credits, raw result)
 * A lead can't have two runs in flight: the claim is inserted under a transaction-scoped advisory lock
 * only if no unfinished claim from the last 15 minutes exists.
 *
 * Only professional profile fields are filled (job title, LinkedIn URL, city, country), and only when empty.
 * Emails and phone numbers returned by Clay are never stored.
 */

const STARTED = "person_enrichment_started";
const FINISHED = "person_enrichment_finished";

export type PersonEnrichmentOutcome = {
  status: "succeeded" | "failed" | "in_progress" | "skipped";
  fieldsUpdated: EnrichableLeadField[];
  kept: EnrichableLeadField[];
  creditsUsed: number | null;
  message: string;
};

function personRoutineId() {
  return getServerEnv().CLAY_ENRICH_PERSON_ROUTINE_ID ?? DEFAULT_CLAY_ENRICH_PERSON_ROUTINE;
}

/** Inputs Clay's Enrich Person accepts. null when the lead has neither a LinkedIn profile nor an email. */
export function personInputs(lead: { linkedinUrl: string | null; email: string | null }): Record<string, string> | null {
  const inputs: Record<string, string> = {};
  if (lead.linkedinUrl && /linkedin\.com\/in\//i.test(lead.linkedinUrl)) inputs[CLAY_PERSON_INPUTS.linkedin] = lead.linkedinUrl;
  if (lead.email) inputs[CLAY_PERSON_INPUTS.email] = lead.email;
  return Object.keys(inputs).length ? inputs : null;
}

const unfinishedClaimSql = (leadId: string) => sql`
  select a.id, a.metadata from activities a
  where a.lead_id = ${leadId} and a.metadata->>'clay' = ${STARTED}
    and a.created_at > now() - make_interval(mins => ${ENRICHMENT_IN_FLIGHT_TTL_MINUTES})
    and not exists (select 1 from activities b where b.lead_id = ${leadId} and b.metadata->>'clay' = ${FINISHED} and b.metadata->>'claimId' = a.id::text)`;

/** Enrich one lead now: claim → start Clay run → wait → fill empty fields. Spends Clay credits (cost not yet measured). */
export async function enrichLeadNow(
  workspaceId: string,
  leadId: string,
  opts: { client?: ClayClient; timeoutMs?: number; pollIntervalMs?: number } = {},
): Promise<PersonEnrichmentOutcome> {
  const db = getDb();
  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  if (!lead) throw new NotFoundError("Lead");
  const inputs = personInputs(lead);
  if (!inputs) throw new ValidationError("Add the lead's LinkedIn profile URL or email so Clay can identify them", { _form: "No identifier" });

  const client = opts.client ?? createClayClient();
  const routine = personRoutineId();
  const claimId = uuidv7();
  const name = leadDisplayName(lead);

  // 1. Claim (atomic, before any credit is spent).
  const claimed = await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`clay-person:${leadId}`}, 0))`),
    db.execute(sql`
      insert into activities (id, workspace_id, lead_id, company_id, type, description, metadata)
      select ${claimId}, ${workspaceId}, ${leadId}, ${lead.companyId}, 'lead_updated', ${`Clay person enrichment started for "${name}"`},
             ${JSON.stringify({ clay: STARTED, routineId: routine, inputs: Object.keys(inputs) })}::jsonb
      where exists (select 1 from leads where id = ${leadId} and workspace_id = ${workspaceId})
        and not exists (${unfinishedClaimSql(leadId)})
      returning id`),
  ]);
  if (!claimed[1].rows.length) {
    return { status: "skipped", fieldsUpdated: [], kept: [], creditsUsed: null, message: "A Clay enrichment for this lead is already in progress" };
  }

  // 2. Start the run (spends credits). The balance read before/after is free and measures the real cost.
  let routineRunId: string;
  const balanceBefore = await client
    .creditBalance()
    .then((b) => b.balance)
    .catch(() => null);
  try {
    routineRunId = await client.startRun(routine, [{ id: claimId, inputs }]);
  } catch (error) {
    const message = error instanceof ClayError ? error.message : "Could not start the Clay run";
    await finish(workspaceId, lead, claimId, { status: "failed", message: `Clay could not start the enrichment: ${message}` });
    throw error;
  }
  await db.execute(
    sql`update activities set metadata = metadata || ${JSON.stringify({ routineRunId, balanceBefore })}::jsonb where id = ${claimId} and workspace_id = ${workspaceId}`,
  );

  // 3. Wait and apply.
  return finalizePersonRun(workspaceId, leadId, {
    client,
    claimId,
    routineRunId,
    balanceBefore,
    timeoutMs: opts.timeoutMs,
    pollIntervalMs: opts.pollIntervalMs,
  });
}

async function finalizePersonRun(
  workspaceId: string,
  leadId: string,
  run: { client: ClayClient; claimId: string; routineRunId: string; balanceBefore: number | null; timeoutMs?: number; pollIntervalMs?: number },
): Promise<PersonEnrichmentOutcome> {
  const db = getDb();
  let results;
  try {
    results = await run.client.waitForResults(run.routineRunId, { timeoutMs: run.timeoutMs ?? 60_000, intervalMs: run.pollIntervalMs ?? 2_500 });
  } catch (error) {
    // Results may still arrive; leave the claim open so the lead page can finalize later.
    const message = error instanceof Error ? redactSecrets(error.message) : "unknown error";
    return { status: "in_progress", fieldsUpdated: [], kept: [], creditsUsed: null, message: `Could not read Clay results yet (${message})` };
  }
  if (results.status === "in_progress") {
    return {
      status: "in_progress",
      fieldsUpdated: [],
      kept: [],
      creditsUsed: null,
      message: "Clay is still processing; results will be applied when you reload the lead",
    };
  }

  const balanceAfter = await run.client
    .creditBalance()
    .then((b) => b.balance)
    .catch(() => null);
  const creditsUsed = run.balanceBefore !== null && balanceAfter !== null ? Math.round((run.balanceBefore - balanceAfter) * 100) / 100 : null;
  const item = results.data.find((d) => d.id === run.claimId) ?? results.data[0];
  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  if (!lead) return { status: "failed", fieldsUpdated: [], kept: [], creditsUsed, message: "The lead was deleted while Clay was working" };

  if (!item || item.status !== "complete") {
    const message = `Clay could not enrich this person: ${item?.error ?? "no result returned"}`;
    await finish(workspaceId, lead, run.claimId, { status: "failed", message, creditsUsed, routineRunId: run.routineRunId });
    return { status: "failed", fieldsUpdated: [], kept: [], creditsUsed, message };
  }

  const mapped = mapClayPerson(item.result);
  const plan = planLeadEnrichment(lead, mapped.fields);
  const message = plan.filled.length ? `Filled ${plan.filled.join(", ")}` : "No empty fields to fill";
  await finish(workspaceId, lead, run.claimId, {
    status: "succeeded",
    message,
    creditsUsed,
    routineRunId: run.routineRunId,
    changes: plan.changes,
    extra: { fieldsUpdated: plan.filled, kept: plan.kept, warnings: mapped.warnings, facts: mapped.facts, result: stripContactDetails(item.result) },
  });
  return { status: "succeeded", fieldsUpdated: plan.filled, kept: plan.kept, creditsUsed, message };
}

/** Write the "finished" activity (and the lead update) once per claim, in one transaction. */
async function finish(
  workspaceId: string,
  lead: typeof leads.$inferSelect,
  claimId: string,
  r: {
    status: "succeeded" | "failed";
    message: string;
    creditsUsed?: number | null;
    routineRunId?: string;
    changes?: Partial<Record<EnrichableLeadField, string>>;
    extra?: Record<string, unknown>;
  },
) {
  const db = getDb();
  const name = leadDisplayName(lead);
  const notFinished = sql`not exists (select 1 from activities where lead_id = ${lead.id} and metadata->>'clay' = ${FINISHED} and metadata->>'claimId' = ${claimId})`;
  const changes = r.changes ?? {};
  // Only fill columns that are still empty at write time (a user edit in the meantime wins).
  const sets = Object.entries(changes).map(([field, value]) => {
    const column = { jobTitle: "job_title", linkedinUrl: "linkedin_url", city: "city", country: "country" }[field as EnrichableLeadField];
    return sql`${sql.raw(column)} = coalesce(nullif(${sql.raw(column)}, ''), ${value})`;
  });
  const metadata = { clay: FINISHED, claimId, status: r.status, routineRunId: r.routineRunId ?? null, creditsUsed: r.creditsUsed ?? null, ...r.extra };
  await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`clay-person:${lead.id}`}, 0))`),
    ...(sets.length
      ? [
          db.execute(
            sql`update leads set ${sql.join(sets, sql`, `)}, updated_at = now() where id = ${lead.id} and workspace_id = ${workspaceId} and ${notFinished}`,
          ),
        ]
      : []),
    db.execute(sql`
      insert into activities (id, workspace_id, lead_id, company_id, type, description, metadata)
      select ${uuidv7()}, ${workspaceId}, ${lead.id}, ${lead.companyId}, 'lead_updated',
             ${r.status === "succeeded" ? `Lead "${name}" enriched with Clay: ${r.message.toLowerCase()}` : `Clay person enrichment failed for "${name}"`},
             ${JSON.stringify(metadata)}::jsonb
      where ${notFinished}`),
  ]);
}

/** Keep the raw result for review, minus emails and phone numbers (we never store contact details from Clay). */
function stripContactDetails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripContactDetails);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !/e-?mail|phone|mobile/i.test(k))
        .map(([k, v]) => [k, stripContactDetails(v)]),
    );
  }
  return value;
}

/** Apply results for runs that were still processing when the request returned (called when the lead page loads). */
export async function refreshOpenPersonEnrichment(workspaceId: string, leadId: string, client?: ClayClient): Promise<void> {
  const open = await getDb().execute(sql`${unfinishedClaimSql(leadId)} and a.workspace_id = ${workspaceId}`);
  for (const row of open.rows as { id: string; metadata: { routineRunId?: string; balanceBefore?: number | null } }[]) {
    if (!row.metadata.routineRunId) continue; // never accepted by Clay; it expires after the TTL
    await finalizePersonRun(workspaceId, leadId, {
      client: client ?? createClayClient(),
      claimId: row.id,
      routineRunId: row.metadata.routineRunId,
      balanceBefore: row.metadata.balanceBefore ?? null,
      timeoutMs: 0,
    }).catch(() => undefined);
  }
}

/** Workspace totals for Settings: finished person enrichments and the credits measured for them. */
export async function personEnrichmentSummary(workspaceId: string) {
  const [row] = await getDb()
    .select({
      runs: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${activities.metadata}->>'status' = 'succeeded')::int`,
      credits: sql<number>`coalesce(sum((${activities.metadata}->>'creditsUsed')::numeric), 0)::float8`,
      measured: sql<number>`count(${activities.metadata}->>'creditsUsed')::int`,
    })
    .from(activities)
    .where(and(eq(activities.workspaceId, workspaceId), sql`${activities.metadata}->>'clay' = ${FINISHED}`));
  return row ?? { runs: 0, succeeded: 0, credits: 0, measured: 0 };
}
