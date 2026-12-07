# GTM Automation Engine

AI-powered B2B prospecting and revenue operations platform. Define an Ideal Customer Profile, import and enrich prospects, qualify them with AI, draft personalized outreach (with human approval), automate workflows through n8n, and sync qualified contacts to HubSpot.

> **Status: Phase 2 (Database) complete.** Neon PostgreSQL schema (14 tables) with Drizzle migrations, verified by integration tests. Modules show an honest "not built yet" state until Phase 3; no metrics or data are simulated.

## Stack

| Layer | Technology |
| --- | --- |
| App | Next.js 16 (App Router), React 19, TypeScript |
| UI | Tailwind CSS v4, shadcn/ui (Radix), Lucide, Recharts |
| Validation | Zod |
| Database | Neon PostgreSQL + Drizzle ORM |
| AI | OpenAI / Gemini / Claude behind one provider interface *(Phase 4)* |
| Automation | n8n via signed webhooks *(Phase 5)* |
| Integrations | Clay, Apollo.io, HubSpot *(Phase 6)* |
| Deploy | Vercel *(Phase 7)* |

## Getting started

Requires Node.js 20.9+.

```bash
npm install
cp .env.example .env.local   # add your Neon DATABASE_URL
npm run db:migrate           # create the schema
npm run db:seed              # owner user + default workspace
npm run dev                  # http://localhost:3000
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

## Roadmap

1. **Foundation**: architecture, design system, app shell, env validation ✅
2. **Database**: Neon, Drizzle schema and migrations ✅
3. **Core app**: dashboard, leads, companies, CRUD APIs, CSV import
4. **AI intelligence**: provider abstraction, ICP builder, qualification and scoring, outreach drafts
5. **Automation**: n8n workflows with execution logging
6. **Integrations**: Clay enrichment, HubSpot sync
7. **Analytics and deployment**: reporting, end-to-end testing, Vercel

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Database](docs/DATABASE.md)
- [API](docs/API.md)
- [Workflows](docs/WORKFLOWS.md)
- [Integrations](docs/INTEGRATIONS.md)
- [Deployment](docs/DEPLOYMENT.md)
