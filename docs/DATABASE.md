# Database

**Status:** planned for Phase 2. The schema will be explained and approved before it is implemented.

- Engine: Neon PostgreSQL (serverless driver, pooled connection string)
- ORM and migrations: Drizzle ORM + drizzle-kit
- Conventions: UUID primary keys, `created_at`/`updated_at` timestamps, foreign keys with explicit `ON DELETE` behavior, indexes on filter/sort columns, unique constraints where needed

Planned tables: `workspaces`, `companies`, `leads`, `icp_profiles`, `qualification_results`, `outreach_drafts`, `activities`, `workflow_executions`, `crm_integrations`, `integration_sync_logs`.

Integration credentials stored in the database will be encrypted with AES-256-GCM using `CREDENTIALS_ENCRYPTION_KEY`.
