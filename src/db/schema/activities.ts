import { index, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { createdAt, id } from "./_shared";
import { companies } from "./companies";
import { activityType } from "./enums";
import { leads } from "./leads";
import { users, workspaces } from "./workspaces";

/**
 * Append-only activity feed ("Recent activity" on the dashboard).
 * Lead/company links use SET NULL so history survives deletions.
 */
export const activities = pgTable(
  "activities",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    type: activityType("type").notNull(),
    description: text("description").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt,
  },
  (t) => [
    index("activities_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
    index("activities_lead_id_idx").on(t.leadId),
    index("activities_company_id_idx").on(t.companyId),
    index("activities_actor_id_idx").on(t.actorId),
  ],
);
