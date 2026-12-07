# GTM Automation Engine

AI-powered B2B prospecting and revenue operations platform. Define an Ideal Customer Profile, import and enrich prospects, qualify them with AI, draft personalized outreach (with human approval), automate workflows through n8n, and sync qualified contacts to HubSpot.

> **Status: Phases 1–6 complete.** Lead and company management, CSV import, ICP Builder, AI lead qualification, AI outreach drafts with human approval, n8n workflow automation, Clay enrichment and approved HubSpot contact sync, all backed by Neon PostgreSQL with workspace isolation. Next: analytics and deployment (Phase 7). No metrics or data are simulated.

## Features

- **Dashboard:** total, qualified and high-fit leads, average ICP score, companies, leads by industry, lead sources, qualification distribution and recent activity, all computed live in PostgreSQL.
- **Leads:** list with search (name, email, company), status and ICP-score filters, sorting, pagination; create, edit, delete with confirmation; detail page with activity timeline.
- **Companies:** list with search, industry filter and lead counts; profile pages with associated leads and enrichment history; deleting a company keeps its leads.
- **CSV import:** upload → auto-mapped columns → server-side validation with row-level errors, in-file and existing duplicate detection → one-transaction import → results. Re-importing the same file creates nothing.
- **ICP Builder:** target industries, locations, company size, job titles, seniority, business characteristics, exclusions; one active profile.
- **AI qualification:** OpenAI or Gemini scores a lead 0–100 against the active ICP with per-criterion evidence (verified / assumption / missing), missing information and a recommended next action. Results are validated, history is kept, and the exact input is stored.
- **AI outreach:** cold email, LinkedIn connection and follow-up drafts personalized only from data on record; edit, regenerate, approve, reject. Nothing is ever sent automatically.
- **n8n automation:** two importable workflows (qualification, outreach) with authenticated webhooks, per-run tokens, idempotency, retries, failure reporting and an execution-history UI. See [Workflows](docs/WORKFLOWS.md).
- **REST API** for all of the above (see [API](docs/API.md)).

## Stack

| Layer | Technology |
| --- | --- |
| App | Next.js 16 (App Router), React 19, TypeScript |
| UI | Tailwind CSS v4, shadcn/ui (Radix), Lucide, Recharts |
| Validation | Zod |
| Database | Neon PostgreSQL + Drizzle ORM |
| AI | OpenAI / Gemini / Claude behind one provider interface *(Phase 4)* |
| Automation | n8n via signed webhooks *(Phase 5)* |
| Enrichment | Clay Public API (company enrichment verified live; optional person enrichment) |
| CRM | HubSpot contact sync (private app, API 2026-09; approved leads only) |
| Deploy | Vercel *(Phase 7)* |

## Getting started

Requires Node.js 20.9+.

```bash
npm install
cp .env.example .env.local   # add your Neon DATABASE_URL
npm run db:migrate           # create the schema
npm run db:seed              # owner user + default workspace
npm run dev                  # http://localhost:3000
# No AI key yet? Try the flows with the labelled offline provider:
AI_PROVIDER=mock npm run dev
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm run test:db` | Database integration tests |
| `npm run db:generate` / `db:migrate` / `db:seed` / `db:studio` | Drizzle workflow (see [Database](docs/DATABASE.md)) |
| `npm run hubspot:fake` | Local fake HubSpot API for demos without a real CRM (see [Integrations](docs/INTEGRATIONS.md#hubspot)) |
| `npm run clay:fake` | Local fake Clay API for demos without spending credits (see [Integrations](docs/INTEGRATIONS.md#clay)) |

## Roadmap

1. **Foundation**: architecture, design system, app shell, env validation ✅
2. **Database**: Neon, Drizzle schema and migrations ✅
3. **Core app**: dashboard, leads, companies, CRUD APIs, CSV import ✅
4. **AI intelligence**: provider abstraction, ICP builder, qualification and scoring, outreach drafts ✅
5. **Automation**: n8n workflows with execution logging ✅
6. **Integrations**: Clay enrichment ✅ (manual, bulk, before qualification), HubSpot contact sync ✅ (approval, upsert by email, history, retries)
7. **Analytics and deployment**: reporting, end-to-end testing, Vercel

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Database](docs/DATABASE.md)
- [API](docs/API.md)
- [Workflows](docs/WORKFLOWS.md)
- [Integrations](docs/INTEGRATIONS.md)
- [Deployment](docs/DEPLOYMENT.md)
