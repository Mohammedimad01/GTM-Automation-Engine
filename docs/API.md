# API

REST endpoints are Next.js Route Handlers in `src/app/api`. They are thin: validate input (Zod) → resolve the current workspace → call the data layer in `src/server/` → respond.

## Conventions

| | |
| --- | --- |
| Success | `{ "data": … }` (lists add `"pagination": { page, pageSize, total, totalPages }`) |
| Error | `{ "error": { "code", "message", "fields"? } }`, where `fields` maps a field name to a message |
| Access | Visitors may only read (`GET`). Every write, plus `/api/enrichments/clay*` and `/api/integrations/*`, needs the owner session cookie (`401 owner_required` otherwise). `/api/automation/*` uses n8n's own credentials. Cross-site browser writes → `403`. See [SECURITY.md](SECURITY.md) |
| Workspace | Every request acts on the current workspace (today: the seeded `default` workspace). Records in other workspaces are reported as **404**, never 403, so their existence isn't revealed. |
| IDs | UUIDs. A malformed id returns 404 without querying the database. |
| Unknown fields | Rejected (400). Clients can't set `workspaceId`, `icpScore`, etc. |
| Secrets | Never returned. Unexpected errors return a reference id; details are logged server-side (redacted). |

| Status | Meaning |
| --- | --- |
| 200 / 201 | OK / created |
| 400 | Malformed JSON, invalid fields (`code: invalid_request`) |
| 401 | `owner_required` (read-only visitor), `invalid_password` (login) |
| 403 | `cross_site_request` (browser write from another origin) |
| 404 | Not found (or in another workspace) |
| 409 | Conflict: duplicate email/domain, or data changed during an import |
| 422 | Business rule: e.g. company not in this workspace, lead would have no identity |
| 429 | `too_many_attempts` (login: 5 per 15 minutes per IP) |
| 500 | Unexpected error (with reference id) |
| 502 / 503 / 504 | AI provider error / unavailable or not configured / timeout |
| 503 | Database unreachable / workspace not seeded / automation not configured |

## Authentication (owner)

| Endpoint | Notes |
| --- | --- |
| `POST /api/auth/login` `{ password }` | Owner sign-in. Sets the `gtm_owner` cookie (httpOnly, SameSite=Lax, Secure in production, 7 days). 401 wrong password (+750 ms delay), 429 after 5 failures in 15 minutes, 503 `login_not_configured` without `OWNER_PASSWORD`/`AUTH_SECRET` |
| `POST /api/auth/logout` | Clears the cookie |

With neither variable set and `NODE_ENV` ≠ production (local development, tests), every request is treated as the owner.

Long-running routes set `maxDuration` for Vercel: AI qualification/outreach and Clay waits 120 s, HubSpot sync 60 s, bulk Clay 300 s. AI errors add `ai_quota_exceeded` (503) when a provider's plan quota is exhausted.

## Leads

### `GET /api/leads`
Query: `search` (name, email or company name), `status` (lead status), `score` (`80-100`, `60-79`, `40-59`, `0-39`, `unscored`), `companyId`, `sort` (`created_desc` default, `created_asc`, `score_desc`, `score_asc`; unscored leads always last), `page` (default 1), `pageSize` (default 25, max 100). Invalid values fall back to defaults.

### `POST /api/leads` → 201
```json
{ "firstName": "Jane", "lastName": "Doe", "email": "Jane@Acme.com", "jobTitle": "CTO", "companyId": "…", "status": "new" }
```
At least one of `email`, `linkedinUrl`, `firstName`, `lastName` is required. Emails are lowercased; URLs get `https://`. Duplicate email in the workspace (any casing) → 409. `companyId` from another workspace → 422. Records a `lead_created` activity in the same transaction.

### `GET /api/leads/:id`
The lead with its company (`{ id, name, domain, industry }` or `null`).

### `PATCH /api/leads/:id`
Partial update. `""` or `null` clears a field. A status change records `lead_status_changed` (with from/to); other changes record `lead_updated`. No-op updates record nothing.

### `DELETE /api/leads/:id`
Deletes the lead, its qualification results and drafts (DB cascade). Activity history is kept. Returns `{ "id": … }`.

## Companies

### `GET /api/companies`
Query: `search` (name or domain), `industry` (case-insensitive), `sort` (`name_asc` default, `created_desc`, `leads_desc`), `page`, `pageSize`. Each item includes `leadCount`.

### `POST /api/companies` → 201
```json
{ "name": "Acme", "website": "https://www.acme.com", "industry": "Software", "employeeCount": 250 }
```
`domain` is normalized (`https://www.Acme.com/x` → `acme.com`) and derived from `website` when omitted. Duplicate domain in the workspace → 409.

### `GET /api/companies/:id` · `PATCH /api/companies/:id`
Read / partial update.

### `DELETE /api/companies/:id`
Deletes the company and its enrichment history. **Its leads are kept and unlinked** (`ON DELETE SET NULL`). Returns `{ "id", "unlinkedLeads" }`.

## CSV import

### `POST /api/import/csv` (multipart/form-data)
| Field | |
| --- | --- |
| `file` | `.csv`, max 5 MB / 5,000 rows, header row required. Comma, semicolon or tab delimited; UTF-8 (BOM ok). |
| `mapping` | JSON `{ field: columnIndex }`. Fields: `email`, `firstName`, `lastName`, `fullName`, `linkedinUrl`, `jobTitle`, `seniority`, `phone`, `city`, `country`, `status`, `notes`, `companyName`, `companyDomain`, `companyWebsite`, `companyIndustry`, `companyEmployees`. At least one identity field is required. |
| `duplicateStrategy` | `skip` (default): existing leads untouched · `update`: non-empty CSV values overwrite, blanks never erase |
| `dryRun` | `true` (default): validate and preview, write nothing · `false`: import |

The server re-parses and re-validates the file (the browser preview is not trusted). Each row gets an `action`: `create`, `update`, `skip_existing`, `skip_duplicate` (same email/LinkedIn as an earlier row, `duplicateOfRow` given) or `invalid` (with `errors`). Company problems (bad domain, `"51-200"` employees) are `warnings`: the value is ignored, never guessed.

Response: `{ committed, fileName, summary: { totalRows, toCreate, toUpdate, skippedExisting, skippedDuplicates, invalid, withWarnings, companiesToCreate, companiesMatched }, rows: [...] }`.

On commit, new companies, new leads, updates and one `leads_imported` activity are written in **one transaction**. If a concurrent change causes a duplicate, nothing is saved (409).

## ICP profiles

| Endpoint | |
| --- | --- |
| `GET /api/icp-profiles` | All profiles, active first |
| `POST /api/icp-profiles` | Create. List fields accept arrays or comma-separated strings. The workspace's first profile is activated automatically. Duplicate name → 409 |
| `GET / PATCH / DELETE /api/icp-profiles/:id` | Read / partial update / delete (past qualifications keep their ICP snapshot) |
| `POST /api/icp-profiles/:id/activate` | Make this the only active profile (one transaction) |
| `POST /api/icp-profiles/:id/deactivate` | Leave no active profile (qualification then returns 422) |

Fields: `name`, `description` (ideal customer description), `targetIndustries`, `targetLocations`, `minEmployees`, `maxEmployees`, `targetJobTitles`, `targetSeniorities`, `businessCharacteristics`, `excludedIndustries`, `excludedLocations`, `exclusionCriteria`.

## AI qualification

### `POST /api/leads/:id/qualify` → 201
Body (optional): `{ "provider": "openai" | "gemini" }`. Compares the lead and its company with the **active ICP**.
```json
{
  "data": {
    "result": {
      "id": "…", "score": 72, "category": "medium_fit",
      "reasoning": "…",
      "matchedCriteria":   [{ "criterion": "Target industry", "result": "match", "evidence": "company.industry is \"Software\"", "basis": "verified" }],
      "unmatchedCriteria": [{ "criterion": "Company size", "result": "unknown", "evidence": "employeeCount is null", "basis": "missing" }],
      "missingInformation": ["Company employee count"],
      "recommendedAction": "…",
      "provider": "openai", "model": "…", "promptVersion": "qualification-v1",
      "inputSnapshot": { "input": { "lead": {…}, "company": {…}, "icp": {…} }, "thresholds": {…}, "guardrails": { "aiScore": 72, "exclusion": null } }
    },
    "statusChange": { "from": "new", "to": "qualified" },
    "ai": { "provider": "openai", "model": "…", "usage": { "inputTokens": 900, "outputTokens": 300, "totalTokens": 1200 }, "latencyMs": 4200 }
  }
}
```
- `basis`: `verified` (stated in the data) · `assumption` (inferred) · `missing` (no data).
- Guardrails in code: category from thresholds; exclusions cap the score at 20; missing fields are detected and listed even if the AI omits them.
- Lead status: only `new`/`enriched` leads move automatically (≥ potential threshold → `qualified`, < low threshold → `disqualified`).
- Errors: 422 no active ICP · 503 provider not configured / rate-limited · 504 timeout · 502 invalid AI output (nothing saved).

### `GET /api/leads/:id/qualifications`
Full history, newest first. Results are never overwritten.

## Outreach drafts

| Endpoint | |
| --- | --- |
| `GET /api/leads/:id/outreach` | Drafts for a lead, newest first |
| `POST /api/leads/:id/outreach` → 201 | Generate `{ channel: "email" \| "linkedin_connection" \| "follow_up", offering?, tone?, instructions?, provider? }`. Creates a **new version** (status `draft`) |
| `GET /api/outreach?status=draft` | Approval queue across the workspace |
| `GET / PATCH /api/outreach/:id` | Read / edit `{ subject?, body? }`. Editing an **approved** draft resets it to `draft` |
| `POST /api/outreach/:id/approve` | Human approval (records approver and time) |
| `POST /api/outreach/:id/reject` | Reject |

There is **no send endpoint**. Approved drafts can be copied or opened in the user's own email client. LinkedIn drafts are limited to 300 characters.

## Automation (n8n)

UI-facing:

| Endpoint | |
| --- | --- |
| `GET /api/workflows` | Workflows, last run, and whether n8n is configured |
| `POST /api/workflows/:key/trigger` | `{ leadId, channel?, offering? }`, header `Idempotency-Key`. Starts (or replays) a run and calls the n8n webhook |
| `GET /api/workflows/:key/definition` | Download the importable n8n JSON |
| `GET /api/workflow-runs?workflow=&status=&leadId=` | Execution history |
| `GET /api/workflow-runs/:id` | One run (polled by the UI) |

n8n-facing (see [WORKFLOWS.md](WORKFLOWS.md)):

| Endpoint | Auth |
| --- | --- |
| `POST /api/automation/runs` `{ workflow, leadId, runId? \| idempotencyKey?, n8nExecutionId?, params? }` | `Bearer N8N_WEBHOOK_SECRET` → `{ runId, runToken, replay }` |
| `GET /api/automation/runs/:id/context?part=lead\|icp\|qualification` | `Bearer <runToken>` |
| `POST /api/automation/runs/:id/qualify` | `Bearer <runToken>`, idempotent |
| `POST /api/automation/runs/:id/outreach` `{ channel?, offering?, tone? }` | `Bearer <runToken>`, idempotent |
| `POST /api/automation/runs/:id/complete` `{ status, error?, failedStep?, n8nExecutionId?, summary? }` | `Bearer <runToken>`, idempotent |

Token hashes are never returned by any endpoint.

## HubSpot CRM

| Endpoint | Notes |
| --- | --- |
| `GET /api/integrations/hubspot` | `tokenConfigured`, `status` (`not_set_up` / `connected` / `disconnected` / `error`), `lastError`, `account { portalId, uiDomain, accountType }`, `lastCheckedAt`, `lastSyncedAt`, `stats`, `apiVersion`, `requiredScopes`, `history` (20). No HubSpot call; never the token. |
| `POST /api/integrations/hubspot/connect` | Validates the token with HubSpot (read-only). 200 `{ connected: true, account }` or `{ connected: false, error, kind }`; every check is logged. |
| `POST /api/integrations/hubspot/disconnect` | Stops syncing for the workspace; links and history kept. |
| `GET /api/leads/:id/hubspot` | `state` (`not_synced` / `in_progress` / `synced` / `out_of_date` / `failed`), `contactId`, `contactUrl`, `lastSyncedAt`, `history` (10). |
| `POST /api/leads/:id/hubspot/sync` `{ confirm: true }` | The approval. Creates or updates the contact (matched by email). → `{ status: "succeeded" \| "skipped", operation, contactId, contactUrl, matchedExisting, message }`. Also the retry. |

Errors: not connected 409 `hubspot_not_connected`, no email 422, token rejected 502 `hubspot_auth`, missing scopes 502 `hubspot_missing_scopes`, invalid data 422 `hubspot_validation`, conflict 409 `hubspot_conflict`, rate limited / unavailable 503, timeout 504. Messages never contain the token.

## Clay enrichment

All of these spend Clay credits only where noted, and only after an explicit confirmation from the UI.

| Endpoint | Credits | Notes |
| --- | --- | --- |
| `POST /api/companies/:id/enrich` `{ overwrite?: false }` | ≈0.5 | Waits up to ~60 s. → `{ enrichment, skippedReason, company }`. A company already being enriched is not enriched twice (the request waits for the running run). |
| `GET /api/companies/:id/enrichments` | none | History, newest first (open runs are finalized first). |
| `GET /api/enrichments/clay` | none | `configured`, `autoEnrichBeforeQualification`, live `balance` (or `balanceError`), `estimatedCreditsPerCompany`, `usage`, `bulkPreview { count, estimatedCredits, companies }`. |
| `POST /api/enrichments/clay/bulk` `{ confirm: true, companyIds? }` | ≈0.5 each | `confirm` must be `true`. Without `companyIds`, uses the bulk preview (≤100). 202 `{ routineRunId, started, skipped, estimatedCredits }`; results are applied in the background. |
| `GET /api/enrichments/clay/runs/:runId` | none | Progress `{ done, finished, total, succeeded, failed }`; applies results when complete (idempotent). |
| `POST /api/leads/:id/enrich` `{ confirm: true }` | unknown (measured per run) | Optional person enrichment. Fills empty job title / LinkedIn / city / country; never stores emails or phones. |
| `POST /api/leads/:id/qualify` `{ provider?, enrich? }` | ≈0.5 if enrichment runs | `enrich` overrides `CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION`. Response adds `enrichment` (attempted, status, fields filled, missing, error/reason). |

Clay errors map to: not configured 503 `clay_not_configured`, rejected key 502, rate limited 503, timeout 504, invalid input 422.

## Dashboard

### `GET /api/dashboard`
Live metrics for the workspace: `totals { leads, qualifiedLeads, highFitLeads, scoredLeads, averageIcpScore (null if none scored), companies }`, `leadsByIndustry` (top 7 + `__other__` + `__unknown__`), `leadsBySource`, `qualification` (every fit category + `unscored`), `recentActivity`. "Qualified" = status Qualified, Contacted, Engaged, Meeting booked or Won.

## Health

### `GET /api/health`
Runs a live query against the database. Public callers (uptime monitors) get only `{ "status": "ok", "time": "…", "database": { "status": "connected" } }`. The signed-in owner also gets database details and which integrations have credentials set (names and booleans only):

```json
{
  "status": "ok",
  "time": "2026-12-07T06:00:00.000Z",
  "database": { "status": "connected", "latencyMs": 41, "database": "neondb", "serverVersion": "17.12", "tableCount": 14, "appliedMigrations": 2 },
  "integrations": [{ "key": "database", "configured": true, "phase": 2 }, { "key": "ai", "configured": false, "phase": 4 }]
}
```

200 healthy (or DB not configured), 503 `status: "degraded"` when the database query fails, 500 invalid environment (details only in server logs). Always `cache-control: no-store`.

## Analytics

The Analytics page (`/analytics`) is server-rendered from `getAnalyticsMetrics()` (`src/server/analytics.ts`) plus the dashboard metrics: AI qualification runs by provider, Clay runs/fields/credits, drafts by status and channel, HubSpot syncs (created/updated/failed, linked leads), n8n runs per workflow (succeeded/failed/in progress) and leads added per week. There is no separate JSON endpoint.
