import { relations } from "drizzle-orm";

import { activities } from "./activities";
import { companies, companyEnrichments } from "./companies";
import { icpProfiles } from "./icp";
import { integrationSyncLogs, integrations, leadExternalLinks } from "./integrations";
import { leads } from "./leads";
import { outreachDrafts } from "./outreach";
import { qualificationResults } from "./qualification";
import { workflowExecutions, workflows } from "./workflows";
import { users, workspaces } from "./workspaces";

// Relations power Drizzle's relational query API (db.query.leads.findMany({ with: { company: true } })).
// They don't change the database; foreign keys are defined on the tables.

export const usersRelations = relations(users, ({ many }) => ({
  workspaces: many(workspaces),
}));

export const workspacesRelations = relations(workspaces, ({ one, many }) => ({
  owner: one(users, { fields: [workspaces.ownerId], references: [users.id] }),
  companies: many(companies),
  leads: many(leads),
  icpProfiles: many(icpProfiles),
  activities: many(activities),
  workflows: many(workflows),
  integrations: many(integrations),
}));

export const companiesRelations = relations(companies, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [companies.workspaceId], references: [workspaces.id] }),
  leads: many(leads),
  enrichments: many(companyEnrichments),
}));

export const companyEnrichmentsRelations = relations(companyEnrichments, ({ one }) => ({
  company: one(companies, { fields: [companyEnrichments.companyId], references: [companies.id] }),
}));

export const leadsRelations = relations(leads, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [leads.workspaceId], references: [workspaces.id] }),
  company: one(companies, { fields: [leads.companyId], references: [companies.id] }),
  qualificationResults: many(qualificationResults),
  outreachDrafts: many(outreachDrafts),
  activities: many(activities),
  externalLinks: many(leadExternalLinks),
}));

export const icpProfilesRelations = relations(icpProfiles, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [icpProfiles.workspaceId], references: [workspaces.id] }),
  qualificationResults: many(qualificationResults),
}));

export const qualificationResultsRelations = relations(qualificationResults, ({ one, many }) => ({
  lead: one(leads, { fields: [qualificationResults.leadId], references: [leads.id] }),
  icpProfile: one(icpProfiles, { fields: [qualificationResults.icpProfileId], references: [icpProfiles.id] }),
  outreachDrafts: many(outreachDrafts),
}));

export const outreachDraftsRelations = relations(outreachDrafts, ({ one }) => ({
  lead: one(leads, { fields: [outreachDrafts.leadId], references: [leads.id] }),
  qualificationResult: one(qualificationResults, {
    fields: [outreachDrafts.qualificationResultId],
    references: [qualificationResults.id],
  }),
  approvedBy: one(users, { fields: [outreachDrafts.approvedById], references: [users.id] }),
}));

export const activitiesRelations = relations(activities, ({ one }) => ({
  workspace: one(workspaces, { fields: [activities.workspaceId], references: [workspaces.id] }),
  actor: one(users, { fields: [activities.actorId], references: [users.id] }),
  lead: one(leads, { fields: [activities.leadId], references: [leads.id] }),
  company: one(companies, { fields: [activities.companyId], references: [companies.id] }),
}));

export const workflowsRelations = relations(workflows, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [workflows.workspaceId], references: [workspaces.id] }),
  executions: many(workflowExecutions),
}));

export const workflowExecutionsRelations = relations(workflowExecutions, ({ one }) => ({
  workflow: one(workflows, { fields: [workflowExecutions.workflowId], references: [workflows.id] }),
  lead: one(leads, { fields: [workflowExecutions.leadId], references: [leads.id] }),
}));

export const integrationsRelations = relations(integrations, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [integrations.workspaceId], references: [workspaces.id] }),
  syncLogs: many(integrationSyncLogs),
  leadLinks: many(leadExternalLinks),
}));

export const leadExternalLinksRelations = relations(leadExternalLinks, ({ one }) => ({
  lead: one(leads, { fields: [leadExternalLinks.leadId], references: [leads.id] }),
  integration: one(integrations, { fields: [leadExternalLinks.integrationId], references: [integrations.id] }),
}));

export const integrationSyncLogsRelations = relations(integrationSyncLogs, ({ one }) => ({
  integration: one(integrations, { fields: [integrationSyncLogs.integrationId], references: [integrations.id] }),
  lead: one(leads, { fields: [integrationSyncLogs.leadId], references: [leads.id] }),
}));
