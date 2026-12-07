import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { id, timestamps } from "./_shared";
import { draftStatus, outreachChannel } from "./enums";
import { leads } from "./leads";
import { qualificationResults } from "./qualification";
import { users } from "./workspaces";

/** AI-written message drafts. A person must approve before anything is sent. */
export const outreachDrafts = pgTable(
  "outreach_drafts",
  {
    id: id(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    qualificationResultId: uuid("qualification_result_id").references(() => qualificationResults.id, {
      onDelete: "set null",
    }),
    channel: outreachChannel("channel").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    status: draftStatus("status").notNull().default("draft"),
    /** Increments on each regenerate/edit of the same draft thread. */
    version: integer("version").notNull().default(1),
    provider: text("provider"),
    model: text("model"),
    approvedById: uuid("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("outreach_drafts_lead_created_idx").on(t.leadId, t.createdAt.desc()),
    index("outreach_drafts_status_idx").on(t.status),
    index("outreach_drafts_qualification_result_id_idx").on(t.qualificationResultId),
    index("outreach_drafts_approved_by_id_idx").on(t.approvedById),
    check("outreach_drafts_version_chk", sql`${t.version} >= 1`),
    // Enforce human-in-the-loop at the database level.
    check(
      "outreach_drafts_approval_chk",
      sql`${t.status} not in ('approved', 'sent') or ${t.approvedAt} is not null`,
    ),
    check("outreach_drafts_sent_chk", sql`${t.status} <> 'sent' or ${t.sentAt} is not null`),
  ],
);
