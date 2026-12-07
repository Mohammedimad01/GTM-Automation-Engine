# Database

Neon PostgreSQL 17, accessed with Drizzle ORM. Schema source of truth: `src/db/schema/`. Migrations: `drizzle/`.

## Entity-relationship overview

```
users ──< workspaces (owner)
            │
            ├──< companies ──< company_enrichments        (enrichment history)
            │       │
            │       └──< leads (company_id, SET NULL)
            │              ├──< qualification_results ──< outreach_drafts
            │              ├──< outreach_drafts
            │              ├──< lead_external_links >── integrations
            │              └──< activities (lead_id, SET NULL)
            ├──< icp_profiles ──< qualification_results (icp_profile_id, SET NULL)
            ├──< activities
            ├──< workflows ──< workflow_executions
            └──< integrations ──< integration_sync_logs
```

`──<` means one-to-many. Every business table hangs off a **workspace** (the tenant boundary), so one database can later serve several teams or clients.

### Diagram

```mermaid
erDiagram
  users ||--o{ workspaces : owns
  workspaces ||--o{ companies : has
  workspaces ||--o{ leads : has
  workspaces ||--o{ icp_profiles : has
  workspaces ||--o{ activities : logs
  workspaces ||--o{ workflows : has
  workspaces ||--o{ integrations : has
  companies ||--o{ company_enrichments : "enrichment history"
  companies |o--o{ leads : employs
  leads ||--o{ qualification_results : "scored by"
  icp_profiles |o--o{ qualification_results : "against"
  leads ||--o{ outreach_drafts : "drafts for"
  qualification_results |o--o{ outreach_drafts : "based on"
  leads ||--o{ lead_external_links : "linked to"
  integrations ||--o{ lead_external_links : "e.g. HubSpot contact id"
  integrations ||--o{ integration_sync_logs : "every sync attempt"
  workflows ||--o{ workflow_executions : runs
  leads |o--o{ workflow_executions : "run for"
  leads |o--o{ activities : about
  companies |o--o{ activities : about
```

## Tables

| Table | Purpose | Key rules |
| --- | --- | --- |
| `users` | Workspace owner (one is seeded). Sign-in is a single owner password (see SECURITY.md); per-user accounts are post-MVP | Email unique, case-insensitive |
| `workspaces` | Tenant boundary | `slug` unique; owner can't be deleted while owning a workspace (`RESTRICT`) |
| `companies` | Accounts we prospect into | Domain unique per workspace (case-insensitive); employee count ≥ 0 |
| `company_enrichments` | Append-only history of every enrichment attempt (Clay, Apollo, manual, AI) | Records provider, status, fields changed, raw payload |
| `leads` | Prospects (people) | Email unique per workspace (case-insensitive); must have at least one of email / LinkedIn / name; `icp_score` 0–100 |
| `icp_profiles` | Ideal Customer Profile definitions | At most **one active** per workspace (partial unique index); `max_employees ≥ min_employees` |
| `qualification_results` | Append-only AI scoring history | Score 0–100; stores reasoning, missing info, model, prompt version and the exact input the AI saw |
| `outreach_drafts` | AI message drafts | `approved`/`sent` **require** `approved_at`; `sent` requires `sent_at` (human-in-the-loop enforced by the database) |
| `activities` | Activity feed | Keeps history when a lead/company is deleted (`SET NULL`) |
| `workflows` | n8n workflows the app can trigger | `key` unique per workspace |
| `workflow_executions` | Each workflow run: input, output, timing, error | Partial index on failed runs |
| `integrations` | Connected systems (HubSpot, Clay, Apollo, n8n) | One per provider per workspace; credentials stored **encrypted** only. HubSpot uses an env-var token, so `encrypted_credentials` stays null and the row holds status, last error and field mapping |
| `lead_external_links` | Lead ↔ external record (e.g. HubSpot contact ID) | Unique per integration, both ways, so syncs update instead of duplicating |
| `integration_sync_logs` | Append-only log of every sync attempt | Never stores credentials |

## Design decisions

- **UUID primary keys, generated as UUIDv7 by the app.** UUIDv7 starts with a timestamp, so new rows land at the end of the index (fast inserts, natural time ordering). Inserts from outside the app (n8n, SQL console) fall back to `gen_random_uuid()`.
- **`timestamptz` everywhere.** `created_at` on every table; `updated_at` on mutable tables, maintained by a `BEFORE UPDATE` trigger (`set_updated_at()`) so it stays correct even for raw SQL updates.
- **Every foreign key is indexed.** Postgres doesn't do this automatically; without it, joins and cascading deletes scan whole tables. A unit test (`src/db/schema.test.ts`) enforces this for future migrations.
- **Delete behavior is deliberate.** Deleting a workspace removes everything in it (`CASCADE`). Deleting a lead removes its scores, drafts and CRM links, but **keeps** activity and workflow history (`SET NULL`). Deleting a company keeps its leads.
- **Score is denormalized onto `leads`.** `leads.icp_score` / `fit_category` hold the latest result for fast sorting and filtering; `qualification_results` keeps full history.
- **Enums for closed sets** (lead status, source, fit category, draft status…). Typos become database errors instead of silent bad data.
- **Text arrays for ICP criteria** (`target_industries text[]` etc.). They're simple lists that are always read and written as a whole.
- **Business rules in the database, not just the UI.** Check constraints and unique indexes protect data even when it arrives via n8n or CSV import.

## Indexes

Chosen for the queries the app will run: leads by workspace + status / score / source / created date, companies by industry and name, latest qualification and drafts per lead, activity feed by date, executions per workflow, and a partial index for failed executions. Case-insensitive uniqueness uses expression indexes on `lower(email)` and `lower(domain)`.

## Connections

- **App (`src/db/index.ts`):** Neon's **HTTP driver**. Each query is one HTTPS request, so there's no connection pool to exhaust on serverless (Vercel). Use the **pooled** connection string.
- **Migrations (`scripts/migrate.ts`):** all pending migrations run in **one Neon HTTP transaction**: all apply or none do. Bookkeeping uses Drizzle's standard `drizzle.__drizzle_migrations` table, so `drizzle-kit` stays compatible.

## Environments (Neon branches)

A Neon **branch** is an instant copy-on-write copy of the database: same schema and data at the moment it was created, then independent.

| Branch | Purpose |
| --- | --- |
| `main` | Production. Only the deployment uses it. |
| `dev` | Local development and automated tests. Safe to fill with test data or reset from `main`. |

Safety rails: integration tests read only `TEST_DATABASE_URL` and abort if Postgres reports the production branch (`current_setting('neon.branch_id')`); `db:migrate` and `db:seed` refuse production without `--production`.

Workflow for a schema change: generate the migration → `npm run db:migrate` on `dev` → `npm run test:db` → commit → at deployment, `npm run db:migrate -- --production` with the production `DATABASE_URL`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run db:generate` | Generate a new migration from schema changes |
| `npm run db:migrate` | Apply pending migrations (transactional) |
| `npm run db:seed` | Create the owner user and `default` workspace (idempotent, no fake data) |
| `npm run db:studio` | Browse the database in Drizzle Studio |
| `npm run db:check` | Validate migration files are consistent |
| `npm run test:db` | Integration tests for constraints, cascades and triggers against the real DB |

## Workflow for schema changes

1. Edit files in `src/db/schema/`.
2. `npm run db:generate -- --name short_description` and review the SQL in `drizzle/`.
3. `npm run db:migrate`, then `npm run test:db`.
4. Commit schema and migration together. Never edit an applied migration; add a new one.

## How the app uses the schema (Phase 3)

No schema changes or migrations were needed for Phase 3.

- **Duplicates:** emails and domains are normalized (lowercase, bare domain) before saving; the case-insensitive unique indexes are the final guard and their violations become 409 responses.
- **CSV import** looks up existing leads with `lower(email) IN (…)`, which matches the `(workspace_id, lower(email))` index.
- **Lead counts per company** and **dashboard breakdowns** are computed with `GROUP BY` queries scoped to the workspace.
- **Known gap:** `activity_type` has no `company_updated` / `company_deleted` values, so company edits and deletions are not written to the activity feed (company creation is). Adding them needs a small migration; proposed for a later phase.

## How Phases 4–5 use the schema

No schema changes or migrations were needed.

- `icp_profiles`: ICP Builder; the partial unique index guarantees one active profile; activation is one transaction (deactivate others → activate).
- `qualification_results`: `matched_criteria` / `unmatched_criteria` (jsonb) hold structured `{ criterion, result, evidence, basis }` objects (the TypeScript annotation in the schema says `string[]`; the cast is isolated in `src/server/qualification.ts`). `input_snapshot` stores the exact AI input, thresholds and guardrail outcome.
- `leads.icp_score / fit_category / qualified_at / status` are updated in the same transaction as the result insert.
- `outreach_drafts`: one row per generated version; the check constraints enforce approval timestamps; editing approved text resets approval.
- `workflows` / `workflow_executions`: one row per n8n run. `input` holds the idempotency key, trigger, params and the **hash** of the run token; `output` holds per-step state/results and the final summary. Run ids are UUIDv5 of (workspace, workflow, idempotency key), so the primary key itself prevents duplicates.
- `activities`: `lead_qualified`, `icp_profile_updated`, `outreach_draft_*`, `workflow_executed` (with token usage, latency, provider in `metadata`).

## Current state

| | |
| --- | --- |
| Neon project | `gtm-automation-engine` (AWS us-east-1, Postgres 17), branches `main` (production) and `dev` |
| Migrations applied | `0000_initial_schema`, `0001_updated_at_triggers` |
| Seeded | 1 owner user and the `default` workspace on both branches (verified 2026-12-07). Production holds no leads or companies yet; `dev` holds the end-to-end and n8n test records used for screenshots. |
