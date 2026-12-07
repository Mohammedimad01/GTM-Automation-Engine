import "server-only";

import { and, desc, eq, ne, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { getDb } from "@/db";
import { companies, integrations, integrationSyncLogs, leadExternalLinks, leads } from "@/db/schema";
import { leadDisplayName } from "@/lib/display";
import { getServerEnv } from "@/lib/env";
import { HUBSPOT_API_VERSION, HUBSPOT_CONTACT_MAPPING, hubspotContactUrl, leadSyncState, mapLeadToContactProperties, type LeadSyncState } from "@/lib/hubspot";
import { redactSecrets } from "@/lib/redact";

import { activityInsert } from "../activities";
import { AppError, ConflictError, NotFoundError, ValidationError } from "../errors";
import { createHubSpotClient, HubSpotError, type HubSpotAccount, type HubSpotClient } from "./client";

/*
 * HubSpot contact sync, built on the existing tables (no migration):
 *   integrations           one HubSpot row per workspace: status connected/disconnected/error, last error, mapping
 *   lead_external_links    lead ↔ HubSpot contact id (unique both ways → one contact per lead, one lead per contact)
 *   integration_sync_logs  every attempt: connection checks (pull/lookup) and contact syncs (push/create|update)
 *
 * The access token stays in HUBSPOT_ACCESS_TOKEN (server env). "Disconnect" switches the workspace's
 * integration off (no sync is possible) without touching the token or the history.
 */

/** A sync attempt still "running" after this long is treated as interrupted. */
export const SYNC_IN_FLIGHT_TTL_MINUTES = 5;

type Integration = typeof integrations.$inferSelect;
export type SyncLog = typeof integrationSyncLogs.$inferSelect;

export async function getHubSpotIntegration(workspaceId: string): Promise<Integration | null> {
  const [row] = await getDb()
    .select()
    .from(integrations)
    .where(and(eq(integrations.workspaceId, workspaceId), eq(integrations.provider, "hubspot")))
    .limit(1);
  return row ?? null;
}

async function ensureIntegrationRow(workspaceId: string): Promise<Integration> {
  const db = getDb();
  await db
    .insert(integrations)
    .values({ id: uuidv7(), workspaceId, provider: "hubspot", status: "disconnected", fieldMapping: { ...HUBSPOT_CONTACT_MAPPING } })
    .onConflictDoNothing({ target: [integrations.workspaceId, integrations.provider] });
  return (await getHubSpotIntegration(workspaceId))!;
}

function errorInfo(error: unknown) {
  if (error instanceof HubSpotError) return { message: error.message, details: { kind: error.kind, status: error.status ?? null, ...error.details } };
  if (error instanceof AppError) return { message: error.message, details: { kind: error.code } };
  return { message: redactSecrets(error instanceof Error ? error.message : "Unknown error"), details: { kind: "unexpected" } };
}

/* ------------------------------------------------------------------ */
/* Connection                                                          */
/* ------------------------------------------------------------------ */

export type ConnectResult = { connected: true; account: HubSpotAccount } | { connected: false; error: string; kind: string };

/**
 * Validate the token (account details + contacts read access) and mark the workspace connected.
 * Every check is logged; a failure leaves the integration in "error" with the reason.
 */
export async function connectHubSpot(workspaceId: string, opts: { client?: HubSpotClient } = {}): Promise<ConnectResult> {
  const db = getDb();
  const integration = await ensureIntegrationRow(workspaceId);
  try {
    const client = opts.client ?? createHubSpotClient();
    const account = await client.accountDetails();
    await client.checkContactsAccess();
    await db.batch([
      db
        .update(integrations)
        .set({ status: "connected", lastError: null })
        .where(and(eq(integrations.id, integration.id), eq(integrations.workspaceId, workspaceId))),
      db.insert(integrationSyncLogs).values({
        id: uuidv7(),
        integrationId: integration.id,
        direction: "pull",
        operation: "lookup",
        status: "succeeded",
        details: { check: "connection", apiVersion: HUBSPOT_API_VERSION, account },
      }),
    ]);
    return { connected: true, account };
  } catch (error) {
    const info = errorInfo(error);
    await db.batch([
      db
        .update(integrations)
        .set({ status: "error", lastError: info.message })
        .where(and(eq(integrations.id, integration.id), eq(integrations.workspaceId, workspaceId))),
      db.insert(integrationSyncLogs).values({
        id: uuidv7(),
        integrationId: integration.id,
        direction: "pull",
        operation: "lookup",
        status: "failed",
        errorMessage: info.message,
        details: { check: "connection", apiVersion: HUBSPOT_API_VERSION, ...info.details },
      }),
    ]);
    return { connected: false, error: info.message, kind: String(info.details.kind) };
  }
}

/** Turn syncing off for this workspace. Links and history are kept; the token itself lives in env. */
export async function disconnectHubSpot(workspaceId: string): Promise<void> {
  const integration = await getHubSpotIntegration(workspaceId);
  if (!integration) return;
  await getDb()
    .update(integrations)
    .set({ status: "disconnected", lastError: null })
    .where(and(eq(integrations.id, integration.id), eq(integrations.workspaceId, workspaceId)));
}

/** Last successful connection check: which HubSpot portal we're connected to (no API call). */
async function lastAccount(integrationId: string): Promise<{ account: HubSpotAccount; checkedAt: Date } | null> {
  const [row] = await getDb()
    .select()
    .from(integrationSyncLogs)
    .where(and(eq(integrationSyncLogs.integrationId, integrationId), eq(integrationSyncLogs.operation, "lookup"), eq(integrationSyncLogs.status, "succeeded")))
    .orderBy(desc(integrationSyncLogs.createdAt))
    .limit(1);
  const account = (row?.details as { account?: HubSpotAccount } | null)?.account;
  return account ? { account, checkedAt: row!.createdAt } : null;
}

export type HubSpotStatus = {
  tokenConfigured: boolean;
  status: "not_set_up" | "connected" | "disconnected" | "error";
  lastError: string | null;
  account: HubSpotAccount | null;
  lastCheckedAt: Date | null;
  lastSyncedAt: Date | null;
  stats: { linkedLeads: number; succeeded: number; failed: number };
};

export async function hubspotStatus(workspaceId: string): Promise<HubSpotStatus> {
  const tokenConfigured = !!getServerEnv().HUBSPOT_ACCESS_TOKEN;
  const integration = await getHubSpotIntegration(workspaceId);
  if (!integration)
    return {
      tokenConfigured,
      status: "not_set_up",
      lastError: null,
      account: null,
      lastCheckedAt: null,
      lastSyncedAt: null,
      stats: { linkedLeads: 0, succeeded: 0, failed: 0 },
    };
  const db = getDb();
  const [last, [links], [counts]] = await Promise.all([
    lastAccount(integration.id),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(leadExternalLinks)
      .where(eq(leadExternalLinks.integrationId, integration.id)),
    db
      .select({
        succeeded: sql<number>`count(*) filter (where ${integrationSyncLogs.status} = 'succeeded')::int`,
        failed: sql<number>`count(*) filter (where ${integrationSyncLogs.status} = 'failed')::int`,
      })
      .from(integrationSyncLogs)
      .where(and(eq(integrationSyncLogs.integrationId, integration.id), eq(integrationSyncLogs.direction, "push"))),
  ]);
  return {
    tokenConfigured,
    status: integration.status,
    lastError: integration.lastError,
    account: last?.account ?? null,
    lastCheckedAt: last?.checkedAt ?? null,
    lastSyncedAt: integration.lastSyncedAt,
    stats: { linkedLeads: links.n, succeeded: counts.succeeded, failed: counts.failed },
  };
}

/* ------------------------------------------------------------------ */
/* Contact sync                                                        */
/* ------------------------------------------------------------------ */

export type SyncOutcome = {
  status: "succeeded" | "skipped";
  /** created: new HubSpot contact; updated: existing contact (linked or matched by email). */
  operation: "create" | "update" | null;
  contactId: string | null;
  contactUrl: string | null;
  matchedExisting: boolean;
  message: string;
  logId: string | null;
};

async function loadLeadForSync(workspaceId: string, leadId: string) {
  const [row] = await getDb()
    .select({ lead: leads, companyName: companies.name, companyWebsite: companies.website, companyDomain: companies.domain })
    .from(leads)
    .leftJoin(companies, and(eq(companies.id, leads.companyId), eq(companies.workspaceId, workspaceId)))
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  if (!row) throw new NotFoundError("Lead");
  const company = row.companyName ? { name: row.companyName, website: row.companyWebsite, domain: row.companyDomain } : null;
  return { lead: row.lead, properties: mapLeadToContactProperties({ ...row.lead, company }) };
}

async function linkFor(integrationId: string, leadId: string) {
  const [link] = await getDb()
    .select()
    .from(leadExternalLinks)
    .where(and(eq(leadExternalLinks.integrationId, integrationId), eq(leadExternalLinks.leadId, leadId)))
    .limit(1);
  return link ?? null;
}

/** Mark sync attempts that never finished (crash, timeout) as failed so the lead can be retried. */
async function expireStaleAttempts(integrationId: string) {
  await getDb()
    .update(integrationSyncLogs)
    .set({ status: "failed", errorMessage: "Interrupted before HubSpot answered. Retry the sync; it will not create a duplicate." })
    .where(
      and(
        eq(integrationSyncLogs.integrationId, integrationId),
        eq(integrationSyncLogs.status, "running"),
        sql`${integrationSyncLogs.createdAt} < now() - make_interval(mins => ${SYNC_IN_FLIGHT_TTL_MINUTES})`,
      ),
    );
}

/**
 * Sync ONE lead to a HubSpot contact. Called only after a person confirmed it in the UI
 * (that confirmation is the CRM-sync approval; nothing is synced automatically).
 *
 * - Linked lead → PATCH that contact (if HubSpot deleted it, fall back to upsert by email).
 * - Not linked → upsert by email: HubSpot updates an existing contact with that email or creates one,
 *   so neither a retry nor an existing CRM record can produce a duplicate.
 * - One attempt per lead at a time (transactional advisory lock + "no running attempt" claim).
 */
export async function syncLeadToHubSpot(workspaceId: string, leadId: string, opts: { client?: HubSpotClient } = {}): Promise<SyncOutcome> {
  const db = getDb();
  const { lead, properties } = await loadLeadForSync(workspaceId, leadId);
  const integration = await getHubSpotIntegration(workspaceId);
  if (!integration || integration.status !== "connected") {
    throw new AppError(409, "hubspot_not_connected", "HubSpot is not connected. Connect it in Settings first.");
  }
  await expireStaleAttempts(integration.id);
  const link = await linkFor(integration.id, leadId);
  const name = leadDisplayName(lead);
  const approval = { approvedVia: "confirmation_dialog", approvedAt: new Date().toISOString() };

  // Missing email: without it HubSpot can't match an existing contact, so a create could duplicate. Refuse, and log why.
  if (!link && !lead.email) {
    const message = "This lead has no email. HubSpot matches contacts by email, so add one before syncing (prevents duplicate contacts).";
    await db.insert(integrationSyncLogs).values({
      id: uuidv7(),
      integrationId: integration.id,
      leadId,
      direction: "push",
      operation: "create",
      status: "failed",
      errorMessage: message,
      details: { kind: "missing_email", approval },
    });
    throw new ValidationError(message, { email: "Required to sync to HubSpot" });
  }

  // Claim the lead (one sync at a time).
  const logId = uuidv7();
  const claim = await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`hubspot-sync:${integration.id}:${leadId}`}, 0))`),
    db.execute(sql`
      insert into integration_sync_logs (id, integration_id, lead_id, direction, operation, status, external_id, details)
      select ${logId}, ${integration.id}, ${leadId}, 'push', ${link ? "update" : "create"}, 'running', ${link?.externalId ?? null},
             ${JSON.stringify({ approval, apiVersion: HUBSPOT_API_VERSION, properties: Object.keys(properties) })}::jsonb
      where exists (select 1 from leads where id = ${leadId} and workspace_id = ${workspaceId})
        and not exists (
          select 1 from integration_sync_logs
          where integration_id = ${integration.id} and lead_id = ${leadId} and status = 'running'
            and created_at > now() - make_interval(mins => ${SYNC_IN_FLIGHT_TTL_MINUTES}))
      returning id`),
  ]);
  if (!claim[1].rows.length) {
    return {
      status: "skipped",
      operation: null,
      contactId: link?.externalId ?? null,
      contactUrl: null,
      matchedExisting: false,
      message: "A sync for this lead is already in progress",
      logId: null,
    };
  }

  let contactId: string;
  let created = false;
  let recoveredMissing = false;
  try {
    const client = opts.client ?? createHubSpotClient();
    if (link) {
      try {
        contactId = (await client.updateContact(link.externalId, properties)).id;
      } catch (error) {
        // Contact deleted or merged in HubSpot: re-match by email instead of failing forever.
        if (!(error instanceof HubSpotError && error.kind === "not_found" && lead.email)) throw error;
        const r = await client.upsertContactByEmail(lead.email, properties);
        contactId = r.id;
        created = r.created;
        recoveredMissing = true;
      }
    } else {
      const r = await client.upsertContactByEmail(lead.email!, properties);
      contactId = r.id;
      created = r.created;
    }

    // Another lead already linked to this HubSpot contact? (e.g. HubSpot matched a secondary email.)
    const [other] = await db
      .select({ leadId: leadExternalLinks.leadId })
      .from(leadExternalLinks)
      .where(and(eq(leadExternalLinks.integrationId, integration.id), eq(leadExternalLinks.externalId, contactId), ne(leadExternalLinks.leadId, leadId)))
      .limit(1);
    if (other) throw new ConflictError(`HubSpot contact ${contactId} is already linked to another lead in this workspace. Merge the two leads first.`);
  } catch (error) {
    const info = errorInfo(error);
    await db.batch([
      db
        .update(integrationSyncLogs)
        .set({
          status: "failed",
          errorMessage: info.message,
          details: sql`coalesce(${integrationSyncLogs.details}, '{}'::jsonb) || ${JSON.stringify(info.details)}::jsonb`,
        })
        .where(eq(integrationSyncLogs.id, logId)),
      // A rejected token or missing scope breaks every sync: surface it on the integration.
      ...(error instanceof HubSpotError && (error.kind === "auth" || error.kind === "missing_scopes")
        ? [db.update(integrations).set({ status: "error", lastError: info.message }).where(eq(integrations.id, integration.id))]
        : []),
    ]);
    throw error;
  }

  const operation = created ? "create" : "update";
  const matchedExisting = !link && !created;
  const account = (await lastAccount(integration.id))?.account ?? null;
  const verb = created ? "created HubSpot contact" : matchedExisting ? "matched existing HubSpot contact" : "updated HubSpot contact";
  await db.batch([
    db.execute(sql`
      insert into lead_external_links (id, lead_id, integration_id, external_id, last_synced_at)
      values (${uuidv7()}, ${leadId}, ${integration.id}, ${contactId}, now())
      on conflict (integration_id, lead_id) do update set external_id = excluded.external_id, last_synced_at = excluded.last_synced_at, updated_at = now()`),
    db
      .update(integrationSyncLogs)
      .set({
        status: "succeeded",
        operation,
        externalId: contactId,
        details: sql`coalesce(${integrationSyncLogs.details}, '{}'::jsonb) || ${JSON.stringify({ created, matchedExisting, recoveredMissing })}::jsonb`,
      })
      .where(eq(integrationSyncLogs.id, logId)),
    db
      .update(integrations)
      .set({ lastSyncedAt: sql`now()` })
      .where(eq(integrations.id, integration.id)),
    activityInsert({
      workspaceId,
      leadId,
      companyId: lead.companyId,
      type: "crm_synced",
      description: `Lead "${name}" synced to HubSpot: ${verb} ${contactId}`,
      metadata: { provider: "hubspot", contactId, operation, matchedExisting, syncLogId: logId },
    }),
  ]);

  return {
    status: "succeeded",
    operation,
    contactId,
    contactUrl: hubspotContactUrl(account, contactId),
    matchedExisting,
    message: `${verb.charAt(0).toUpperCase()}${verb.slice(1)} ${contactId}`,
    logId,
  };
}

/** Exactly the HubSpot properties a sync would send for this lead (for the approval dialog). */
export async function hubspotSyncPreview(workspaceId: string, leadId: string): Promise<Record<string, string>> {
  return (await loadLeadForSync(workspaceId, leadId)).properties;
}

export type LeadHubSpotSync = {
  integrationStatus: HubSpotStatus["status"];
  state: LeadSyncState;
  contactId: string | null;
  contactUrl: string | null;
  lastSyncedAt: Date | null;
  history: SyncLog[];
};

/** Sync status + history for the lead page. */
export async function getLeadHubSpotSync(workspaceId: string, leadId: string): Promise<LeadHubSpotSync | null> {
  const db = getDb();
  const [lead] = await db
    .select({ id: leads.id, updatedAt: leads.updatedAt })
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  if (!lead) return null;
  const integration = await getHubSpotIntegration(workspaceId);
  if (!integration) return { integrationStatus: "not_set_up", state: "not_synced", contactId: null, contactUrl: null, lastSyncedAt: null, history: [] };
  await expireStaleAttempts(integration.id);
  const [link, history, last] = await Promise.all([
    linkFor(integration.id, leadId),
    db
      .select()
      .from(integrationSyncLogs)
      .where(and(eq(integrationSyncLogs.integrationId, integration.id), eq(integrationSyncLogs.leadId, leadId)))
      .orderBy(desc(integrationSyncLogs.createdAt))
      .limit(10),
    lastAccount(integration.id),
  ]);
  return {
    integrationStatus: integration.status,
    state: leadSyncState({ linkedAt: link?.lastSyncedAt ?? null, lastAttempt: history[0] ?? null, leadUpdatedAt: lead.updatedAt }),
    contactId: link?.externalId ?? null,
    contactUrl: link ? hubspotContactUrl(last?.account ?? null, link.externalId) : null,
    lastSyncedAt: link?.lastSyncedAt ?? null,
    history,
  };
}

export type SyncHistoryItem = SyncLog & { leadName: string | null };

/** Recent HubSpot activity for Settings (connection checks and contact syncs). */
export async function listHubSpotSyncHistory(workspaceId: string, limit = 20): Promise<SyncHistoryItem[]> {
  const integration = await getHubSpotIntegration(workspaceId);
  if (!integration) return [];
  const rows = await getDb()
    .select({ log: integrationSyncLogs, firstName: leads.firstName, lastName: leads.lastName, email: leads.email })
    .from(integrationSyncLogs)
    .leftJoin(leads, and(eq(leads.id, integrationSyncLogs.leadId), eq(leads.workspaceId, workspaceId)))
    .where(eq(integrationSyncLogs.integrationId, integration.id))
    .orderBy(desc(integrationSyncLogs.createdAt))
    .limit(Math.min(limit, 100));
  return rows.map((r) => ({
    ...r.log,
    leadName: r.log.leadId && (r.firstName || r.lastName || r.email) ? leadDisplayName({ firstName: r.firstName, lastName: r.lastName, email: r.email }) : null,
  }));
}
