import { pgEnum } from "drizzle-orm/pg-core";

/** Where a lead came from. Drives the "lead sources" chart. */
export const leadSource = pgEnum("lead_source", [
  "manual",
  "csv_import",
  "apollo",
  "clay",
  "hubspot",
  "n8n",
  "api",
]);

/** Pipeline stage of a lead. Drives the qualification funnel. */
export const leadStatus = pgEnum("lead_status", [
  "new",
  "enriched",
  "qualified",
  "disqualified",
  "contacted",
  "engaged",
  "meeting_booked",
  "won",
  "lost",
]);

/** AI fit category derived from the 0–100 ICP score. */
export const fitCategory = pgEnum("fit_category", ["high_fit", "medium_fit", "low_fit", "not_a_fit"]);

export const enrichmentProvider = pgEnum("enrichment_provider", ["clay", "apollo", "manual", "ai_research"]);

export const runStatus = pgEnum("run_status", ["pending", "running", "succeeded", "failed"]);

export const outreachChannel = pgEnum("outreach_channel", ["email", "linkedin_connection", "follow_up"]);

/** Human-in-the-loop: nothing is sent unless a person approved it first. */
export const draftStatus = pgEnum("draft_status", ["draft", "approved", "rejected", "sent"]);

export const integrationProvider = pgEnum("integration_provider", ["hubspot", "clay", "apollo", "n8n"]);

export const integrationStatus = pgEnum("integration_status", ["disconnected", "connected", "error"]);

export const syncDirection = pgEnum("sync_direction", ["push", "pull"]);

export const syncOperation = pgEnum("sync_operation", ["create", "update", "delete", "lookup"]);

export const activityType = pgEnum("activity_type", [
  "lead_created",
  "lead_updated",
  "lead_deleted",
  "leads_imported",
  "lead_status_changed",
  "company_created",
  "company_enriched",
  "icp_profile_updated",
  "lead_qualified",
  "outreach_draft_generated",
  "outreach_draft_approved",
  "outreach_draft_rejected",
  "workflow_executed",
  "crm_synced",
]);
