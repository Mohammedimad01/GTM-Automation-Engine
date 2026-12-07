# Workflows (n8n)

Two n8n workflows automate the GTM pipeline. The importable files live in [`/n8n`](../n8n) (also downloadable from the Automation Center).

| Workflow | Webhook path | What it does |
| --- | --- | --- |
| **Automated Lead Qualification** | `/webhook/gtm-lead-qualification` | Validate input → start run → retrieve lead → retrieve active ICP → AI qualification (the app validates and saves the result, updates the lead status and logs activity in one transaction) → validate result → report success → return result |
| **Personalized Outreach Generation** | `/webhook/gtm-outreach-generation` | Validate input → start run → retrieve prospect → retrieve qualification result → AI personalization + save draft (status `draft`) → notify app → respond "awaiting human approval" |

The outreach workflow **never sends messages**. Drafts wait in the app's Outreach page for a person to approve them.

**Verification status:** both workflows were imported into a real **n8n 2.35.7** instance and executed end to end against this app (success paths, duplicate deliveries, wrong credentials, invalid input, a redirect attempt, business failures, n8n unavailable). See "Tested scenarios" below.

## How the app and n8n talk

```
App ──(1) POST /webhook/gtm-…  [X-GTM-Webhook-Token: secret]──────────────► n8n
                                                                            │
n8n ──(2) POST /api/automation/runs  [Authorization: Bearer secret]────────► App   → { runId, runToken }
n8n ──(3) GET  /api/automation/runs/:id/context?part=…  [Bearer runToken]──► App
n8n ──(4) POST /api/automation/runs/:id/qualify | /outreach  [Bearer runToken] ► App (AI + DB, idempotent)
n8n ──(5) POST /api/automation/runs/:id/complete  [Bearer runToken]────────► App   (success or failure)
```

Each run is one row in `workflow_executions`: status, timing, n8n execution id, inputs, per-step results and error message.

### Security

- **App → n8n:** the Webhook node uses n8n **Header Auth** (`X-GTM-Webhook-Token`). Wrong token → n8n answers 403.
- **n8n → app (start):** `Authorization: Bearer <N8N_WEBHOOK_SECRET>`, compared in constant time.
- **n8n → app (steps):** a **per-run token** returned by step (2). It is random, stored only as a SHA-256 hash, only valid for that run's workspace and lead, and expires after 30 minutes. n8n never holds database credentials or AI keys.
- **No redirection:** the app URL is a constant in the "Validate Input" node. A payload with a different `callbackBaseUrl` is rejected, so a caller can't make n8n send credentials to another host.
- **Workspace validation:** the run defines the workspace; a lead from another workspace is rejected; context endpoints only return the run's own lead.
- **Secrets stay server-side:** the workflow JSON contains no secrets (credentials are referenced by name and filled in inside n8n). Error messages are redacted before storage.

### Idempotency (duplicates are never processed twice)

| Situation | What happens |
| --- | --- |
| Same `Idempotency-Key` sent to `POST /api/workflows/:key/trigger` twice | Same run returned (`replay: true`); n8n is not called again |
| n8n receives the same webhook twice (retry, double delivery) | The run can be claimed only once; the second delivery gets `replay: true` and the workflow answers `{ duplicate: true }` |
| External trigger (no `runId`) with the same `idempotencyKey` | Run id = UUIDv5(workspace, workflow, key) + `INSERT … ON CONFLICT DO NOTHING`: one run, guaranteed by the primary key |
| n8n retries the qualify/outreach step | The step is claimed atomically and its result stored; retries return the stored result, so only one AI call is made |
| A run never reports back | After 30 minutes it is marked failed ("Timed out") |

### Retries and failure reporting

- **App → n8n:** network errors and 5xx are retried 3 times (1 s, 2 s backoff) **only while n8n hasn't claimed the run**. Once claimed, n8n reports the outcome itself, so a re-delivery could only create a duplicate. 4xx (wrong path or credentials) isn't retried. If n8n is unreachable, the run is marked failed: `[Trigger n8n webhook] Could not reach n8n`.
- **Inside n8n:** every HTTP node retries 3 times (2 s apart) and routes errors to **Report Failure**, which records the failing node name and a readable message, for example `[Retrieve Qualification Result] HTTP 422: This lead has not been qualified yet`. Deterministic business errors are retried too (costing a few seconds) because the same setting protects against transient network errors.

## Setup

1. **App environment** (`.env.local`, or Vercel settings):
   ```bash
   N8N_WEBHOOK_BASE_URL=https://your-n8n.example.com/webhook   # n8n "Production URL" prefix
   N8N_WEBHOOK_SECRET=<openssl rand -hex 32>
   APP_BASE_URL=https://your-app.example.com                   # must be reachable from n8n
   N8N_AUTO_QUALIFY=false                                      # true: new leads are qualified automatically
   ```
2. **Generate the workflow files for your app URL** (or edit the `APP_URL` constant in each "Validate Input" node after import):
   ```bash
   APP_URL=https://your-app.example.com npm run n8n:build
   ```
3. **Create two credentials in n8n** (type *Header Auth*):
   - `GTM → n8n webhook token`: Name `X-GTM-Webhook-Token`, Value = the secret.
   - `n8n → GTM app API`: Name `Authorization`, Value = `Bearer <the secret>`.
4. **Import** both files (Workflows → Import from file), select the credentials on the Webhook and "Start Run" nodes, then **activate (publish)** each workflow.
5. Open **Automation Center** in the app: the banner should say "n8n is configured". Pick a lead and click **Run in n8n**.

For local development, n8n on `localhost:5678` and the app on `localhost:3000` work as-is (`npm run n8n:build` defaults to `http://localhost:3000`).

### Triggering from outside the app (e.g. a CRM webhook)

POST to the n8n webhook with the header token and `{ "leadId": "<uuid>", "idempotencyKey": "<stable event id>" }`. Without a stable key, n8n's execution id is used, which does not deduplicate redeliveries.

## Mapping to the requested steps

| Requested step | Where it happens |
| --- | --- |
| Webhook / Validate Input | n8n Webhook (header auth) + "Validate Input" Code node |
| Retrieve Lead Details / Prospect Details | `GET …/context?part=lead` |
| Retrieve Active ICP | `GET …/context?part=icp` (fails clearly if none is active) |
| Retrieve Qualification Result | `GET …/context?part=qualification` (fails clearly if not qualified) |
| AI Qualification → Validate → Save → Update Lead Status → Log Activity | `POST …/qualify`: the app calls the AI, validates the JSON with Zod and writes result, lead update and activity **in one transaction**, then n8n re-checks the result ("Validate AI Result") |
| AI Personalization → Generate Draft → Save Draft | `POST …/outreach` (draft saved with status `draft`) |
| Notify Application / Return Result | `POST …/complete` + "Respond" node |
| Await Human Approval | In the app (Outreach page / lead page): approve, edit or reject |

Saving and status updates happen inside the app rather than as separate n8n calls, so a failure can never leave a score saved without its status update (or the reverse).

## Tested scenarios (real n8n 2.35.7, local)

| # | Scenario | Result |
| --- | --- | --- |
| 1 | App → n8n qualification | Run succeeded; score saved; lead moved New → Qualified |
| 2 | Same Idempotency-Key again | Replay, n8n not called |
| 3 | Duplicate webhook delivery (same runId) | n8n answered `duplicate: true`; nothing reprocessed |
| 4 | Wrong webhook token | 403 from n8n |
| 5 | Invalid `leadId` | 400 "leadId (UUID) is required" |
| 6 | `callbackBaseUrl` pointing elsewhere | 400, rejected |
| 7 | Outreach for an unqualified lead | Run failed: `[Retrieve Qualification Result] HTTP 422 …`; exactly one n8n execution |
| 8 | Outreach for a qualified lead | Draft saved, awaiting approval |
| 9 | External trigger, same key twice | One run; second answered `duplicate: true` |
| 10 | App API without secret / with a forged run token | 401 / 401 |
| 11 | n8n stopped | App retried, then recorded "Could not reach n8n" |

### Re-verification for the release (2026-12-07, real n8n 2.35.7, local)

Same setup as above: the committed `n8n/*.workflow.json` files imported unchanged, two Header Auth credentials, both workflows published, the app on the Neon **dev** branch. The AI step used the labelled **mock** provider (the n8n plumbing is what's under test; live Gemini qualification was verified separately, see [INTEGRATIONS.md](INTEGRATIONS.md#gemini-live-verification)).

| # | Scenario | Result |
| --- | --- | --- |
| 1 | App → n8n qualification | Run `succeeded`, n8n execution #1; lead New → Qualified, score saved, activity logged |
| 2 | Same `Idempotency-Key` again | `replay: true`, n8n not called |
| 3 | Duplicate webhook delivery (same `runId`) | `duplicate: true`, "nothing was processed twice" |
| 4 | Wrong webhook token | 403 from n8n |
| 5 | Invalid `leadId` | 400 "leadId (UUID) is required" |
| 6 | `callbackBaseUrl` pointing elsewhere | 400 "does not match the configured APP_URL" |
| 7 | Outreach for an unqualified lead | Run `failed`: `[Retrieve Qualification Result] HTTP 422: This lead has not been qualified yet` |
| 8 | Outreach for a qualified lead | Run `succeeded`, draft saved with status `draft` (awaiting approval) |
| 9 | External trigger, same `idempotencyKey` twice | One run; the second call answered `duplicate: true` |
| 10 | App API without secret / forged run token | 401 / 401 |
| 11 | Unknown lead via external trigger | n8n reported the failure (502 to the caller); no run is created for a lead that doesn't exist in the workspace |
| 12 | n8n stopped | App retried, then recorded `[Trigger n8n webhook] Could not reach n8n` (≈4 s) |

Persistence checked afterwards: 4 runs in the Automation Center with their n8n execution ids and errors, 2 qualification results (runs 1 and 9), 1 draft awaiting approval, lead status Qualified. On the n8n side every execution finished as `success`, including run 7: its failure path ("Report Failure") is a handled branch, so n8n shows success while the app records the run as failed with the reason.

Automated equivalents (no n8n needed) run in `npm run test:db` (`src/server/automation/automation.integration.test.ts`).
