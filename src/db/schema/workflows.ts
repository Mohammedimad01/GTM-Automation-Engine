import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { createdAt, id, timestamps } from "./_shared";
import { leads } from "./leads";
import { runStatus } from "./enums";
import { workspaces } from "./workspaces";

/** n8n workflows the app knows how to trigger. */
export const workflows = pgTable(
  "workflows",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Stable machine key used in code, e.g. "lead_qualification". */
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** Path appended to N8N_WEBHOOK_BASE_URL. */
    webhookPath: text("webhook_path").notNull(),
    n8nWorkflowId: text("n8n_workflow_id"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("workflows_workspace_key_uq").on(t.workspaceId, t.key)],
);

/** Every workflow run: input, output, timing, and failure details. */
export const workflowExecutions = pgTable(
  "workflow_executions",
  {
    id: id(),
    workflowId: uuid("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    status: runStatus("status").notNull().default("pending"),
    n8nExecutionId: text("n8n_execution_id"),
    input: jsonb("input").$type<Record<string, unknown>>(),
    output: jsonb("output").$type<Record<string, unknown>>(),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    createdAt,
  },
  (t) => [
    index("workflow_executions_workflow_created_idx").on(t.workflowId, t.createdAt.desc()),
    index("workflow_executions_lead_id_idx").on(t.leadId),
    // Partial index: the Automation Center's "failures" view only scans failed rows.
    index("workflow_executions_failed_idx").on(t.createdAt.desc()).where(sql`${t.status} = 'failed'`),
    check("workflow_executions_duration_chk", sql`${t.durationMs} is null or ${t.durationMs} >= 0`),
  ],
);
