# Deployment

Target: **Vercel** (Next.js) + **Neon** (PostgreSQL, `main` branch) + **hosted n8n** + **GitHub** (`main` deploys to production).

## Environments

| | Development | Production |
| --- | --- | --- |
| App | `npm run dev` (localhost:3000) | Vercel project, Production environment |
| Database | Neon branch `dev` (`br-ancient-wildflower-bb9smpks`) | Neon branch `main` (`br-mute-cake-bbtmqz7r`) |
| Tests | `npm test`, `npm run test:db` (dev branch only) | **Never.** Integration tests abort if they detect the production branch |
| AI | `AI_PROVIDER=mock` allowed | `mock` is refused at startup |
| Access | Open (no owner password set) | Read-only for visitors, owner sign-in for changes |
| n8n | Local n8n (`localhost:5678`) | Hosted n8n (n8n Cloud or self-hosted, HTTPS) |
| Credentials | Separate dev keys / test portal | Separate production keys. Never reuse the dev `N8N_WEBHOOK_SECRET` or `AUTH_SECRET` |

## 1. Production database (Neon `main`)

The production branch was migrated and seeded earlier. Status verified read-only on 2026-12-07: 2 migrations applied (`0000_initial_schema`, `0001_updated_at_triggers`), 14 tables, 9 `updated_at` triggers, 1 workspace, 1 owner user. Phase 7 adds **no** migrations.

Before every deploy that adds a migration:

```bash
# Use the production URL for this one command only (it is not in .env.local)
DATABASE_URL='<neon main pooled URL>' npm run db:migrate -- --production
```

`db:migrate` prints the target branch, refuses production without `--production`, and applies all pending migrations in **one transaction**. Never run `db:seed` against production a second time without reason (it's idempotent, but production needs only the owner and workspace). **Never** reset or overwrite the production branch.

Demo data: sign in as the owner and import [`docs/demo/demo-leads.csv`](demo/demo-leads.csv) (fictional companies on `.example` domains). Do not import real prospects: visitors can read everything.

## 2. Vercel project

1. Vercel → **Add New → Project → Import** `Mohammedimad01/GTM-Automation-Engine`. Framework preset: Next.js. Build command `npm run build`, install `npm ci`. Node.js 20+.
2. **Settings → Environment Variables → Production** (mark secrets as *Sensitive*):

| Variable | Required | Value |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon **main** branch, *pooled* connection string |
| `NEON_PRODUCTION_BRANCH_ID` | recommended | `br-mute-cake-bbtmqz7r` (safety guard for scripts) |
| `OWNER_PASSWORD` | yes | Long random password (≥ 12 chars) |
| `AUTH_SECRET` | yes | `openssl rand -hex 32` |
| `AI_PROVIDER` | yes | `gemini` (or `openai`) |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | yes (for the chosen provider) | Production key |
| `GEMINI_MODEL` / `OPENAI_MODEL` | optional | Override the default model |
| `AI_FALLBACK_PROVIDER` | optional | Second provider for outages |
| `APP_BASE_URL` | for n8n | `https://<your-domain>` |
| `N8N_WEBHOOK_BASE_URL` | for n8n | `https://<your-n8n>/webhook` |
| `N8N_WEBHOOK_SECRET` | for n8n | `openssl rand -hex 32` (production-only value) |
| `N8N_AUTO_QUALIFY` | optional | `false` (recommended for a public demo) |
| `CLAY_API_KEY` | optional | Clay Public API key |
| `CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION` | optional | `false` (recommended: no automatic credit use) |
| `HUBSPOT_ACCESS_TOKEN` | optional | Private app token (contacts read + write) |

Do **not** set `HUBSPOT_API_BASE_URL`, `CLAY_API_BASE_URL` (local fakes only) or `AI_PROVIDER=mock`.

3. **Deployment Protection:** keep *Vercel Authentication* on **Preview** deployments only (previews share production variables unless you scope them; scope secrets to *Production*).
4. **Firewall (recommended):** add a rate-limit rule for `/api/auth/login` (e.g. 10 requests / minute / IP).
5. Deploy: push to `main` (or *Redeploy*). Startup validates every variable; a bad value fails fast with a clear message in the logs.

## 3. Hosted n8n

1. Use n8n Cloud or a self-hosted n8n on HTTPS. Version tested: **2.35.7**.
2. Generate the workflows for the production URL:
   ```bash
   APP_URL=https://<your-domain> npm run n8n:build
   ```
3. In n8n create two **Header Auth** credentials with the production `N8N_WEBHOOK_SECRET`:
   - `GTM → n8n webhook token`: name `X-GTM-Webhook-Token`, value `<secret>`
   - `n8n → GTM app API`: name `Authorization`, value `Bearer <secret>`
4. Import `n8n/lead-qualification.workflow.json` and `n8n/outreach-generation.workflow.json`, select the credentials on the Webhook and "Start Run" nodes, then **publish** both.
5. Set `N8N_WEBHOOK_BASE_URL` in Vercel to n8n's production webhook prefix and redeploy.
6. Verify from the app: Automation Center → *Run in n8n* on a demo lead → the run shows *succeeded* with an n8n execution id. Details: [WORKFLOWS.md](WORKFLOWS.md).

## 4. Post-deploy checks

```bash
curl -s https://<your-domain>/api/health          # {"status":"ok",…,"database":{"status":"connected"}}
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://<your-domain>/api/leads   # 401 (visitors are read-only)
```

Then in a browser: open the dashboard as a visitor ("Read-only demo" badge, no write buttons), sign in at `/login`, check **Settings** (database connected, Clay balance, HubSpot *Re-check connection*), and run one lead through qualification.

Uptime monitoring: point any monitor (e.g. Vercel Checks, UptimeRobot) at `/api/health`. It returns 503 when the database query fails.

## 5. Error monitoring

- **Vercel Logs / Observability:** unexpected API errors are logged as `[api] unexpected error ref=<id>: <redacted message>`; the user sees the same `ref` in the error message, so a report can be matched to the log line.
- **AI calls** log one JSON line per call (`event: "ai_call"`, provider, model, latency, token usage, outcome); prompts and keys are never logged.
- **Integration failures** are stored in the database with the reason: `workflow_executions.error_message`, `company_enrichments.error_message`, `integration_sync_logs.error_message`, and shown in the Automation Center, company pages, lead pages and the CRM page.
- Optional: add Sentry (`@sentry/nextjs`) for alerting. Not included in the MVP.

## 6. Rollback

- **App:** Vercel → Deployments → pick the last good deployment → **Instant Rollback** (or *Promote to Production*). No rebuild needed; environment variables are shared.
- **Bad configuration:** fix the variable in Vercel and redeploy; nothing is stored in the database.
- **Database:** migrations are forward-only and transactional (a failed migration applies nothing). To recover data, use Neon **point-in-time restore** to a new branch from before the change, check it, then switch `DATABASE_URL` or restore. Never reset the `main` branch in place.
- **n8n:** deactivate the workflow in n8n to stop automation immediately; the app keeps working without it (runs fail with "Could not reach n8n").
- **Integrations:** Settings → HubSpot → *Disconnect* stops CRM sync; set `CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION=false` to stop automatic credit use.

## Local development

```bash
npm install
cp .env.example .env.local   # DATABASE_URL = Neon dev branch
npm run db:migrate
npm run db:seed
AI_PROVIDER=mock npm run dev # or set GEMINI_API_KEY / OPENAI_API_KEY
```

Optional local fakes: `npm run clay:fake`, `npm run hubspot:fake` (see [INTEGRATIONS.md](INTEGRATIONS.md)).
