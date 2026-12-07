# Integrations

| Integration | Purpose | Env vars | Status |
| --- | --- | --- | --- |
| Neon PostgreSQL | Primary database (`main` = production, `dev` = development/tests) | `DATABASE_URL`, `TEST_DATABASE_URL` | **Working**: migrations, live queries and integration tests pass on `dev` |
| OpenAI | Qualification and outreach (Structured Outputs) | `OPENAI_API_KEY`, `OPENAI_MODEL` | **Implemented, not yet verified live**: request/response handling unit-tested with mocked HTTP; no API key in the build environment |
| Google Gemini | Qualification and outreach (JSON Schema output) | `GEMINI_API_KEY`, `GEMINI_MODEL` | **Qualification verified live** (2026-12-07, see [Gemini live verification](#gemini-live-verification)). Outreach: request format verified live; full in-app generation blocked by the free-tier daily quota |
| Mock AI provider | Deterministic offline provider for tests and keyless demos | `AI_PROVIDER=mock` | Working; **refused in production**; results are labelled "Mock AI · deterministic test output" |
| n8n | Workflow automation | `N8N_WEBHOOK_BASE_URL`, `N8N_WEBHOOK_SECRET`, `APP_BASE_URL`, `N8N_AUTO_QUALIFY` | **Verified** end to end against a real n8n 2.35.7 instance (see [WORKFLOWS.md](WORKFLOWS.md)) |
| HubSpot | CRM contact sync (approved leads only) | `HUBSPOT_ACCESS_TOKEN` | **Verified live** (2026-12-07): connection check, contact create, then update of the same contact (one contact in HubSpot, no duplicate). Error paths tested against a mocked HubSpot API |
| Clay | Company enrichment (+ optional person enrichment) | `CLAY_API_KEY`, `CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION`, optional `CLAY_ENRICH_COMPANY_ROUTINE_ID`, `CLAY_ENRICH_PERSON_ROUTINE_ID` | **Company enrichment verified live** (2 real companies, 2026-12-07). Person enrichment implemented, **not yet verified live** |
| Apollo | Sourcing | `APOLLO_API_KEY` | Deferred |

## AI providers

All AI calls go through `src/server/ai` (server-only; keys never reach the browser):

- **Provider abstraction:** `AiProvider.complete()` is implemented by `OpenAiProvider`, `GeminiProvider` and `MockProvider`. Business code (qualification, outreach) calls `generateStructured()` and never a provider directly.
- **Default and fallback:** `AI_PROVIDER` picks the default; `AI_FALLBACK_PROVIDER` is tried on outages (timeout, 429, 5xx). Auth errors, refusals and bad requests are **not** hidden behind a fallback. The lead page lets you choose any configured provider per run.
- **Structured output:** each request carries a JSON Schema generated from the Zod contract (`src/lib/qualification.ts`, `src/lib/outreach.ts`). OpenAI uses `response_format: json_schema` (strict); Gemini uses `responseMimeType: application/json` + `responseJsonSchema`.
- **Validation:** every response is parsed and validated with Zod. Invalid output gets one repair attempt (the validation errors are sent back); still invalid → error, nothing saved.
- **Timeouts and retries:** `AI_TIMEOUT_MS` (default 60 s) per call. A transient error (429, 5xx, network) is retried once on the same provider after 1.5 s, then the fallback provider is tried. Timeouts and daily-quota errors are not retried.
- **Thinking models:** Gemini 3.x and OpenAI reasoning models spend "thinking" tokens from the same output budget. The providers add 4,096 tokens of headroom and Gemini runs with `thinkingLevel: "low"` (2.5 models: `thinkingBudget: 1024`), so the JSON is never cut off. Found live: without it, a real qualification ended with `MAX_TOKENS`.
- **Logging:** each call logs `{ task, provider, model, latencyMs, usage, outcome }` (never prompts or keys). Token usage and latency are also stored in the activity record of each qualification and draft.
- **Models:** `OPENAI_MODEL` (default `gpt-5.6`) and `GEMINI_MODEL` (default `gemini-3.5-flash`). These defaults could not be confirmed against the providers' model lists from the build environment, so check them and override if needed.
- **Privacy:** prompts include the lead's name, title, location, email **domain** (not the address), notes and company facts. Phone numbers and full email addresses are not sent.

### Gemini live verification

Run on 2026-12-07 with a **free-tier** Gemini API key (requests are made by the app, the key is injected server-side):

| Check | Result |
| --- | --- |
| Model availability | `gemini-3.5-flash` (the default) exists: `GET /v1beta/models/gemini-3.5-flash` → 200 |
| `npm run ai:smoke -- gemini` | Score 70, every criterion with a basis; company size and business characteristics reported as **unknown/missing** (not counted as matches). 10.7 s, 692 input / 302 output tokens |
| In-app qualification (end-to-end test lead at a Clay-enriched company) | Score **95 / High fit**, 6 criteria (5 verified, 1 assumption), 3 missing lead fields listed. 11–24 s, ~1,156 input / ~430 output tokens |
| Model reported by Google | Requests for `gemini-3.5-flash` were answered by `gemini-3.6-flash`; the app stores the model Google reports |
| Outreach request (exact JSON schema) | 200, valid JSON |
| In-app outreach generation | Not completed live: the key's free tier allows **20 generate requests per day**, used up by the testing. The edit/approve flow was verified with the labelled mock provider |

Findings fixed during the test: thinking tokens exhausting the output budget (`MAX_TOKENS`), a 30 s timeout that was too short, no retry on a single transient 503, and a misleading "try again shortly" message for a daily quota (now "quota exhausted").

**For a public demo, use a paid-tier key** (or OpenAI): 20 requests a day is not enough.

### Verifying live

```bash
# .env.local: OPENAI_API_KEY=… and/or GEMINI_API_KEY=…
npm run ai:smoke            # one realistic qualification per configured provider
npm run ai:smoke -- gemini  # one provider
```

The script prints the validated score, criteria, missing information, latency and token usage. It also warns if the model treated missing data as a match.

## HubSpot

Authentication uses a **private app access token** (no OAuth: one workspace, one HubSpot account). The token lives only in the server env var `HUBSPOT_ACCESS_TOKEN`; it is never stored in the database, returned by an API or sent to the browser.

### Set up

1. In HubSpot: **Settings → Integrations → Private Apps → Create a private app** (in newer accounts: *Development → Legacy apps → Create → Private*).
2. Scopes (*Scopes* tab): **`crm.objects.contacts.read`** and **`crm.objects.contacts.write`**. Nothing else is needed.
3. Copy the access token into `HUBSPOT_ACCESS_TOKEN` (`.env.local`, or Vercel project settings) and restart the app.
4. **Settings → HubSpot CRM → Connect HubSpot.** The app calls `GET /account-info/2026-09/details` and reads one contact to prove the token and the read scope (read-only). Write access is proven by the first sync.

**Disconnect** switches syncing off for the workspace and keeps links and history. To revoke access completely, also delete or rotate the token in HubSpot and remove the env var.

### How contact sync works

- API version **2026-09** (HubSpot's date-based versioning; supported until 18 months after release).
- **Approval:** a lead is sent only when someone clicks *Sync to HubSpot* on the lead page and approves the dialog, which lists the exact properties to be sent. Nothing syncs on create, import, qualification or from n8n, and no emails are sent. The approval is recorded on the sync attempt (`details.approval`).
- **Matching and duplicates:**
  - A lead not yet linked is sent with `POST /crm/objects/2026-09/contacts/batch/upsert` and `idProperty: "email"`. HubSpot updates the contact that has that email, or creates one. So an existing CRM contact is linked, not duplicated, and a retry can't create a second contact.
  - A linked lead is updated with `PATCH /crm/objects/2026-09/contacts/{id}`. If that contact was deleted in HubSpot, the app re-matches by email.
  - A lead **without email** is refused (and the attempt logged): without an email HubSpot can't match, so a create could duplicate.
  - Concurrent clicks run one sync (transactional advisory lock + "no running attempt" claim). An attempt stuck for 5 minutes is marked interrupted and can be retried.
- **Field mapping** (standard properties, confirmed in the connected portal): email → `email`, first/last name → `firstname`/`lastname`, job title → `jobtitle`, phone → `phone`, city → `city`, country → `country`, LinkedIn → `hs_linkedin_url`, company name → `company`, company website (or domain) → `website`. **Empty values are never sent**, so a sync never erases data entered in HubSpot. Lifecycle stage and lead status are left to HubSpot.
- **Storage (existing tables, no migration):** `integrations` (one HubSpot row per workspace: status, last error, mapping), `lead_external_links` (lead ↔ contact id, unique both ways), `integration_sync_logs` (every connection check and sync: status, operation, contact id, error, HubSpot category and correlation id), plus a `crm_synced` activity on success.
- **Errors and retries:**

| Situation | What happens |
| --- | --- |
| Invalid / revoked token (401) | Not retried. Integration marked *error* with the reason; syncs blocked until reconnected |
| Missing scopes (403 `MISSING_SCOPES`) | Not retried; the missing scope names are shown |
| Missing email | Refused before calling HubSpot; logged |
| Duplicate contact | Prevented by email upsert; a 409 (e.g. changing email to one another contact has) shows the existing contact id |
| Invalid property / value (400) | Not retried; HubSpot's message and the property names are shown |
| Rate limit (429) | Retried with backoff (honours `Retry-After`, burst window 10 s); the **daily** limit is not retried |
| 5xx / network error / timeout (15 s) | Retried up to 4 attempts with backoff. All writes are idempotent, so retrying can't duplicate |

Failed attempts show on the lead page and in **CRM Integration** with a **Retry sync** button.

### Live verification (2026-12-07)

Run through the app's own API against the real HubSpot account (API 2026-09), dev database, with the owner's approval. Every step below was confirmed from both sides: the app's sync log and HubSpot's CRM search.

| # | Step | Result |
| --- | --- | --- |
| 1 | `POST /api/integrations/hubspot/connect` | `connected: true`: token accepted, account details read (UI domain `app-na2.hubspot.com`), contacts read access OK |
| 2 | Pre-check in HubSpot (CRM search, email `gtm-engine-test@example.com`) | 0 contacts (so the next sync must create) |
| 3 | Create test lead "GTM Engine Test" in the app | Lead created |
| 4 | `POST /api/leads/:id/hubspot/sync` **without** `confirm` | **400**: refused (no approval, nothing sent) |
| 5 | Sync with `{ confirm: true }` | `operation: "create"`, contact **614869338811**, `matchedExisting: false`; properties sent: `email`, `firstname`, `lastname`, `jobtitle` |
| 6 | Edit the lead (job title, city) | Lead page state: **out of date** (`out_of_date`) |
| 7 | Sync again with `{ confirm: true }` | `operation: "update"`, **same** contact 614869338811; properties sent: `email`, `firstname`, `lastname`, `jobtitle`, `city` |
| 8 | Check in HubSpot (CRM search by email) | **total: 1** contact (id 614869338811), job title and city updated, `createdate` 15:51:24Z, `lastmodifieddate` 15:51:33Z: no duplicate |

Recorded in the app (dev database):

| Table | Evidence |
| --- | --- |
| `integration_sync_logs` | `pull/lookup succeeded` 15:51:21Z · `push/create succeeded` 614869338811 15:51:24Z · `push/update succeeded` 614869338811 15:51:33Z; each push carries `approval { approvedVia: "confirmation_dialog", approvedAt }` and `apiVersion: "2026-09"` |
| `lead_external_links` | one link: lead "GTM Engine Test" → 614869338811 |
| `activities` | two `crm_synced` entries: "created HubSpot contact 614869338811", then "updated HubSpot contact 614869338811" |
| `integrations` | HubSpot row `connected`, `encrypted_credentials` null (the token is never stored in the database) |

Cleanup afterwards:

- The test contact 614869338811 was deleted from HubSpot (identity confirmed first; `DELETE` → 204; a lookup by ID then returns *not found*).
- The real token was only ever a network secret of the development cloud environment, injected by its proxy. It was never in the repository, `.env.local`, the database or any API response. It is removed in that environment's settings.
- The dev lead "GTM Engine Test" and its sync history were kept as demo data. Its HubSpot link now points to the deleted contact, so the next approved sync re-matches by email and creates a new contact (the "contact deleted in HubSpot" recovery path).
- Production was not involved: the production database has no integration, link or sync rows, and no deployment exists yet.

### Local demo without a real CRM

```bash
npm run hubspot:fake   # fake HubSpot API on :4020 (2026-09 shapes, in-memory)
HUBSPOT_ACCESS_TOKEN=fake-local-token HUBSPOT_API_BASE_URL=http://localhost:4020 npm run dev
```

Leads whose email starts with `fail-` are rejected by the fake (to demo failures and retries). Automated tests always use `src/test/fake-hubspot.ts`; `src/test/setup.ts` removes any real token.

## Clay

Clay's Public API (`https://api.clay.com/public/v0`, header `clay-api-key`) runs Clay-managed **functions** asynchronously:
`POST /routines/{functionId}/run` with 1–100 items → 202 `{ routine_run_id }`, then `GET /routines/run/{id}/results` (202 while running, 200 when complete). The key lives only on the server (`src/server/clay/client.ts`); the browser never sees it.

| Function | Id (default) | Input | Live status |
| --- | --- | --- | --- |
| Enrich Company | `function:t_0tpnwb4js9WwmuSc6Zm` | `Company Identifier` (LinkedIn company URL, domain or website) | Verified |
| Enrich Person | `function:t_0tpnwb4zcjNzoUE5Qnj` | `Professional Profile URL` and/or `Email` | Not verified (no live run yet) |

### Live test (2026-12-07)

Authentication (`GET /me`) succeeded. Two public companies were enriched (1 run each) with the user's approval (budget: 2 credits).
**Measured cost: 0.5 credits + 1 action execution per company** (balance 1500 → 1499). Reading the balance (`GET /credits/balance`) is free. Routine discovery (`GET /routines`) returns 403 for this workspace, so function ids come from the Clay connector and can be overridden with env vars.

Fields returned by Enrich Company (result wrapped as `{ "Enrich Company": { … } }`):

| Clay field | Example | Used for |
| --- | --- | --- |
| `domain`, `website` | `example.com`, `https://example.com` | company domain / website (validated) |
| `url` | LinkedIn company URL | company LinkedIn URL |
| `industry` | `Software Development` | company industry |
| `employee_count` | `7400` (number) | company employee count |
| `structured_locations[]` (`city`, `country_iso`, `is_headquarters`), `locality`, `country` (ISO-2) | `South San Francisco`, `US` | company city / country (ISO → name) |
| `description` | text | company description |
| `size`, `annual_revenue`, `total_funding_amount_range_usd`, `founded`, `type` | `5,001-10,000 employees`, `1B-10B`, `Privately Held` | stored as **facts**, shown to the AI as third-party data |
| `derived_datapoints` (sometimes): `business_type[]`, `pattern_tags`, `business_stage`, `revenue_streams[]` | `B2B, SaaS` | facts |
| also: `name`, `slug`, `org_id`, `company_id`, `clay_company_id`, `logo_url`, `locations[]`, `specialties[]`, `follower_count`, `last_refresh`, `structured_locations_count` | | kept in the raw payload only |

### How enrichment works in the app

- **Manual:** company profile → *Enrich with Clay* → confirmation (≈0.5 credit, missing fields, *overwrite* off by default).
- **Bulk:** Companies → *Enrich with Clay* → preview (count, estimated credits, current balance) → explicit confirmation → **one** Clay run for up to 100 companies. It picks companies missing industry/size/location/description that have an identifier and were not enriched in the last 30 days.
- **Before qualification:** when `CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION=true` (default `false`), or when the Qualify checkbox is ticked, the lead's company is enriched first, but **only** if data the active ICP uses is missing and Clay hasn't already enriched it in the last 30 days. If Clay fails or is slow (45 s), qualification still runs on the available data; the reasoning says so and lists what is missing, and the outcome is stored in `input_snapshot.guardrails.enrichment`. The n8n qualify step follows the env setting.
- **Person (optional):** lead page → *Enrich person*. Fills only empty job title, LinkedIn URL, city, country. Emails and phone numbers returned by Clay are **never stored**. The cost is unknown until the first live run; the app records the measured credits.

Safety rules:

- **No silent credit use:** every run comes from a confirmation, an explicit checkbox, or the auto-enrich setting you turned on. Each run records the balance before and after (free endpoint) and the measured cost.
- **No duplicates:** a company (or lead) is claimed in one transaction (advisory lock + "nothing already in flight") before Clay is called. Concurrent requests share the run; claims expire after 15 minutes.
- **Manual data wins:** only empty fields are filled unless *overwrite* is chosen. A domain that belongs to another company is skipped with a warning.
- **History:** every run is a row in `company_enrichments` (status, fields filled, kept values, credits, raw result, mapped facts) plus an activity entry. Person runs are activity entries (`lead_updated`, `metadata.clay`). No schema change was needed.
- **Retries and rate limits:** Clay allows 300 requests/min per workspace. The client paces requests, honours `Retry-After` on 429, and retries reads on 5xx/network errors. Starting a run is **never retried** on 5xx or network errors (it could double-spend); only on 429, which means nothing ran.

### Local demo without credits

```bash
npm run clay:fake    # fake Clay API on :4010 (structure of real responses, sample values)
CLAY_API_KEY=fake CLAY_API_BASE_URL=http://localhost:4010/public/v0 AI_PROVIDER=mock npm run dev
```

A company whose domain starts with `fail-` fails on purpose. Tests always use the fake; `src/test/setup.ts` removes any real Clay key.

## Qualification thresholds

`QUALIFICATION_THRESHOLDS="80,60,40"` → High fit 80–100, Potential fit 60–79, Low fit 40–59, Poor fit 0–39. They're configurable prioritization rules, not guarantees of buying intent. The app computes the category from the score; the AI never chooses it.
