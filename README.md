# GTM Automation Engine

A B2B prospecting and revenue-operations app that takes a prospect from **"a name and a company"** to **"a qualified, CRM-ready contact with an approved first message"**: Clay enrichment → AI qualification against your Ideal Customer Profile → AI-drafted outreach with human approval → HubSpot sync, built on Next.js 16 and Neon PostgreSQL. Two n8n workflows can trigger the qualification and outreach-drafting steps from outside the app.

**Live demo:** [gtm-automation-engine.vercel.app](https://gtm-automation-engine.vercel.app) (read-only; fictional demo data).

Every automated step is visible and logged. Anything that costs money or leaves the system (enrichment credits, CRM writes) needs an explicit approval, and the app never sends messages.

![Dashboard](docs/screenshots/dashboard.png)

## What it does

| Module | Highlights |
| --- | --- |
| **Dashboard / Analytics** | Live database metrics: leads, qualification breakdown, average ICP score, industries, sources, Clay runs and credits, drafts by status, CRM syncs, n8n successes and failures |
| **Leads / Companies** | Search, filters, sorting, CRUD with confirmation, activity timelines; CSV import with column auto-mapping, row-level validation, duplicate detection and an all-or-nothing transaction |
| **Clay enrichment** | Company enrichment (manual, bulk, or before qualification) fills only empty fields; credit cost shown before every run and measured after; duplicate runs prevented |
| **ICP Builder** | Industries, locations, size, titles, seniority, traits, exclusions; one active profile |
| **AI qualification** | Gemini or OpenAI scores 0–100 with per-criterion evidence (*verified / assumption / missing*); thresholds and exclusions enforced in code; the exact model input is stored with every result |
| **AI outreach** | Cold email, LinkedIn note and follow-up drafts from data on record; edit, regenerate, approve, reject. No send function |
| **HubSpot** | Approved leads only; upsert by email (no duplicates), empty values never overwrite CRM data; full sync history with HubSpot's error reasons and retry |
| **n8n** | Two importable workflows (qualification, outreach) with token authentication both ways, per-run tokens, idempotent steps and failure reporting |
| **Access** | Public read-only demo; the owner signs in to change data or trigger paid calls |

| Lead qualified by Gemini | Clay enrichment |
| --- | --- |
| ![Lead](docs/screenshots/lead-qualified-owner.png) | ![Company](docs/screenshots/company-enriched-by-clay.png) |
| **Analytics** | **CRM sync history** |
| ![Analytics](docs/screenshots/analytics.png) | ![CRM](docs/screenshots/crm-hubspot.png) |

More: [Automation Center](docs/screenshots/automation-center.png) · [Outreach](docs/screenshots/outreach-drafts.png) · [ICP Builder](docs/screenshots/icp-builder.png) · [Mobile](docs/screenshots/mobile-dashboard.png) · [Sign-in](docs/screenshots/owner-sign-in.png)

## Verified

Tested on 2026-12-07 ([full test report](docs/TEST_REPORT.md)):

| | Result |
| --- | --- |
| End-to-end workflow in the browser (12 steps) | ✅ live Clay enrichment (7 fields), live Gemini qualification (95/100 with evidence), draft edit/approve, live HubSpot sync verified in HubSpot |
| n8n 2.35.7 (real instance) | ✅ 12 scenarios: auth, duplicates, invalid input, redirect attempt, failure reporting, n8n down |
| HubSpot | ✅ create, then update the same contact (no duplicate), verified from HubSpot |
| Automated tests | ✅ 121 unit + 100 database integration tests (fakes for paid APIs) |
| Security checks on a production build | ✅ visitors read-only, forged sessions and cross-site writes rejected, login rate limited, no secrets in the client bundle |

## Architecture

```mermaid
flowchart LR
  B[Browser] --> P[proxy.ts: read-only visitors, owner writes]
  P --> N[Next.js 16: Server Components + /api]
  N --> D[(Neon PostgreSQL)]
  N --> AI[Gemini / OpenAI]
  N --> C[Clay]
  N --> H[HubSpot]
  N <--> W[n8n]
```

All third-party calls and secrets are server-side. Every query is scoped to a workspace; writes run in one transaction with an activity record. Details: [Architecture](docs/ARCHITECTURE.md) (with the GTM workflow diagram) · [Database](docs/DATABASE.md) (ER diagram).

## Stack

Next.js 16 (App Router, Cache Components) · React 19 · TypeScript · Tailwind CSS v4 + shadcn/ui · Zod · Drizzle ORM + Neon PostgreSQL · Gemini / OpenAI · Clay Public API · HubSpot CRM API (2026-09) · n8n · Vitest · Playwright · Vercel

## Quick start

Requires Node.js 20.9+ and a Neon database (`dev` branch).

```bash
npm install
cp .env.example .env.local        # DATABASE_URL, TEST_DATABASE_URL = Neon dev branch
npm run db:migrate && npm run db:seed
AI_PROVIDER=mock npm run dev      # http://localhost:3000, offline AI labelled "Mock AI"
```

Try Clay and HubSpot without accounts: `npm run clay:fake` and `npm run hubspot:fake` ([setup guide](docs/SETUP.md)).

| Script | Purpose |
| --- | --- |
| `npm run dev` / `build` / `start` | Development server / production build / serve the build |
| `npm test` · `npm run test:db` | Unit tests · database integration tests (Neon dev branch only) |
| `npm run lint` · `npm run typecheck` | ESLint · TypeScript |
| `npm run db:migrate` · `db:seed` · `db:generate` · `db:studio` | Drizzle workflow ([Database](docs/DATABASE.md)) |
| `npm run ai:smoke -- gemini` | Live AI check (costs tokens) |
| `npm run n8n:build` | Regenerate the n8n workflow files for your app URL |
| `npm run clay:fake` · `npm run hubspot:fake` | Local fake Clay / HubSpot APIs |

## Documentation

| | |
| --- | --- |
| [Setup](docs/SETUP.md) | Local setup and every environment variable |
| [Deployment](docs/DEPLOYMENT.md) | Vercel + Neon + hosted n8n, health checks, monitoring, rollback |
| [Architecture](docs/ARCHITECTURE.md) | System and GTM workflow diagrams, design principles |
| [Database](docs/DATABASE.md) | Schema, ER diagram, migrations, environments |
| [API](docs/API.md) | REST endpoints, access rules, errors |
| [Integrations](docs/INTEGRATIONS.md) | AI providers, Clay, HubSpot: behaviour and live verification |
| [Workflows](docs/WORKFLOWS.md) | n8n workflows, security, idempotency, tested scenarios |
| [Security](docs/SECURITY.md) | Access model, secrets, validation, known limitations |
| [Test report](docs/TEST_REPORT.md) | Mocked vs live tests, defects found and fixed |
| [Case study](docs/CASE_STUDY.md) | Problem, solution, engineering challenges, verified outcomes |
| [Demo script](docs/DEMO_SCRIPT.md) | 8–10 minute walkthrough |

## Limitations

- **Single owner.** No user accounts or roles; one shared owner password. Activities are not attributed to a person.
- **Public read access.** Visitors can read all demo data: never load real prospects into the public deployment.
- **AI:** OpenAI is unit-tested only. Gemini qualification is verified live; Gemini outreach was blocked by the free-tier quota during testing (format verified). A free-tier Gemini key (20 requests/day) is too small for a public demo.
- **Clay person enrichment** is implemented but not verified live; its credit cost is unknown.
- **Rate limiting** covers login only and is per server instance; use Vercel Firewall rules for global limits.
- **No Content-Security-Policy** yet.
- **No hosted n8n yet:** the app is deployed on Vercel with a Neon production database, but n8n is not hosted, so the live demo has no n8n connected. Both workflows were verified on a local n8n instance; hosting steps are in [DEPLOYMENT.md](docs/DEPLOYMENT.md).
- No load testing; no business results (reply rates, pipeline) are claimed.
