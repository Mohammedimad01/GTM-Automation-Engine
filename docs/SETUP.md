# Environment setup

How to run the GTM Automation Engine locally, and what every environment variable does. Production values: [DEPLOYMENT.md](DEPLOYMENT.md).

## Prerequisites

- Node.js 20.9+ and npm
- A Neon project with two branches: `main` (production) and `dev` (local development and tests)
- Optional: a Gemini or OpenAI API key, a Clay Public API key, a HubSpot private app token, n8n (local or hosted)

## Local setup

```bash
git clone https://github.com/Mohammedimad01/GTM-Automation-Engine.git
cd GTM-Automation-Engine
npm install
cp .env.example .env.local
```

Set at least `DATABASE_URL` and `TEST_DATABASE_URL` (both the Neon **dev** branch) and `NEON_PRODUCTION_BRANCH_ID`, then:

```bash
npm run db:migrate          # prints the target branch; refuses production without --production
npm run db:seed             # owner user + default workspace (idempotent)
AI_PROVIDER=mock npm run dev   # http://localhost:3000, offline AI, labelled "Mock AI"
```

Without `OWNER_PASSWORD`/`AUTH_SECRET`, local development treats you as the owner (top bar: "Local dev · no sign-in"). Set both to try the read-only visitor mode and the `/login` page locally.

## Environment variables

All variables are read and validated in `src/lib/env.ts` (Zod). An invalid value stops the app at startup with a message naming the variable. Nothing here is ever sent to the browser.

| Variable | Needed for | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Everything | Neon pooled connection string. Local: `dev` branch. Production: `main` branch |
| `TEST_DATABASE_URL` | `npm run test:db` | Neon `dev` branch. Tests abort if it points at production |
| `NEON_PRODUCTION_BRANCH_ID` | Safety guard | `br-…` id of the production branch (not a secret) |
| `SEED_OWNER_EMAIL`, `SEED_OWNER_NAME` | `db:seed` | Optional owner details |
| `OWNER_PASSWORD` | Owner sign-in | ≥ 12 characters. Set together with `AUTH_SECRET` |
| `AUTH_SECRET` | Owner sessions | ≥ 32 characters (`openssl rand -hex 32`). Rotating it signs the owner out |
| `AI_PROVIDER` | AI | `gemini`, `openai` or `mock` (mock: development only) |
| `AI_FALLBACK_PROVIDER` | AI | Optional second provider for outages |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini | Default model `gemini-3.5-flash`. Use a paid-tier key for demos (free tier: 20 requests/day) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI | Default model `gpt-5.6` (not verified live) |
| `AI_TIMEOUT_MS` | AI | Per call, default 60000 |
| `QUALIFICATION_THRESHOLDS` | AI | `high,potential,low`, default `80,60,40` |
| `N8N_WEBHOOK_BASE_URL` | n8n | e.g. `http://localhost:5678/webhook` |
| `N8N_WEBHOOK_SECRET` | n8n | ≥ 32 characters, same value in both n8n credentials |
| `APP_BASE_URL` | n8n | URL n8n uses to call the app back |
| `N8N_AUTO_QUALIFY` | n8n | `true`: new leads go to the qualification workflow automatically |
| `CLAY_API_KEY` | Clay | Public API key (server-side only) |
| `CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION` | Clay | `true`: enrich missing company data before qualification (spends credits) |
| `CLAY_ENRICH_COMPANY_ROUTINE_ID`, `CLAY_ENRICH_PERSON_ROUTINE_ID` | Clay | Override the function ids (`function:t_…`) |
| `CLAY_API_BASE_URL` | Local fake only | `http://localhost:4010/public/v0` with `npm run clay:fake` |
| `HUBSPOT_ACCESS_TOKEN` | HubSpot | Private app token: `crm.objects.contacts.read` + `crm.objects.contacts.write` |
| `HUBSPOT_API_BASE_URL` | Local fake only | `http://localhost:4020` with `npm run hubspot:fake` |
| `APOLLO_API_KEY`, `CREDENTIALS_ENCRYPTION_KEY` | Reserved | Not used by the MVP |

## Local integrations without real accounts

```bash
npm run clay:fake      # fake Clay API on :4010 (no credits)
npm run hubspot:fake   # fake HubSpot API on :4020 (in-memory)
CLAY_API_KEY=fake CLAY_API_BASE_URL=http://localhost:4010/public/v0 \
HUBSPOT_ACCESS_TOKEN=fake-local-token HUBSPOT_API_BASE_URL=http://localhost:4020 \
AI_PROVIDER=mock npm run dev
```

n8n locally: run n8n on `localhost:5678`, follow [WORKFLOWS.md → Setup](WORKFLOWS.md#setup), and set `N8N_WEBHOOK_BASE_URL=http://localhost:5678/webhook`, `APP_BASE_URL=http://localhost:3000`.

## Checks

```bash
npm run lint && npm run typecheck && npm test   # unit tests (no network, no database)
npm run test:db                                 # integration tests on the dev branch
npm run build                                   # production build
npm run ai:smoke -- gemini                      # live AI check (costs tokens)
```

Tests never reach real Clay or HubSpot: `src/test/setup.ts` removes those keys and the suites inject fake clients.
