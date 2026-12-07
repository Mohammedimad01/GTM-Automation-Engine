import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { createdAt, id, timestamps } from "./_shared";
import { integrationProvider, integrationStatus, runStatus, syncDirection, syncOperation } from "./enums";
import { leads } from "./leads";
import { workspaces } from "./workspaces";

/**
 * Connected external systems (HubSpot CRM, Clay, Apollo, n8n), one row per
 * provider per workspace. Credentials are stored ENCRYPTED (AES-256-GCM with
 * CREDENTIALS_ENCRYPTION_KEY); plaintext secrets never touch the database.
 */
export const integrations = pgTable(
  "integrations",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: integrationProvider("provider").notNull(),
    status: integrationStatus("status").notNull().default("disconnected"),
    /** "v1:<iv>:<authTag>:<ciphertext>" (base64). Null when env-var credentials are used. */
    encryptedCredentials: text("encrypted_credentials"),
    /** App field → CRM property, e.g. { "jobTitle": "jobtitle" }. */
    fieldMapping: jsonb("field_mapping").$type<Record<string, string>>().notNull().default({}),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    ...timestamps,
  },
  (t) => [uniqueIndex("integrations_workspace_provider_uq").on(t.workspaceId, t.provider)],
);

/** Which external record (e.g. HubSpot contact) a lead is linked to, so syncs update instead of duplicating. */
export const leadExternalLinks = pgTable(
  "lead_external_links",
  {
    id: id(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("lead_external_links_integration_lead_uq").on(t.integrationId, t.leadId),
    uniqueIndex("lead_external_links_integration_external_uq").on(t.integrationId, t.externalId),
    index("lead_external_links_lead_id_idx").on(t.leadId),
  ],
);

/** Append-only log of every sync attempt, for the CRM sync status view and debugging. */
export const integrationSyncLogs = pgTable(
  "integration_sync_logs",
  {
    id: id(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    direction: syncDirection("direction").notNull(),
    operation: syncOperation("operation").notNull(),
    status: runStatus("status").notNull(),
    externalId: text("external_id"),
    /** Request/response summary. Never contains credentials. */
    details: jsonb("details").$type<Record<string, unknown>>(),
    errorMessage: text("error_message"),
    createdAt,
  },
  (t) => [
    index("integration_sync_logs_integration_created_idx").on(t.integrationId, t.createdAt.desc()),
    index("integration_sync_logs_lead_id_idx").on(t.leadId),
  ],
);
