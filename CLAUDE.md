# GTM Automation Engine: project instructions for Claude Code

@AGENTS.md

## What this is
AI-powered B2B prospecting and revenue operations platform (portfolio project).
Modules: Dashboard, Leads, Companies, ICP Builder, AI Qualification, AI Outreach,
Automation Center (n8n), CRM Integration (HubSpot), Analytics, Settings.

## Stack
- Next.js 16 (App Router, `cacheComponents: true`), React 19, TypeScript strict
- Tailwind CSS v4 (tokens in `src/app/globals.css`), shadcn/ui (Radix) in `src/components/ui`, Lucide icons, Recharts
- Zod for validation (env, API inputs, AI output)
- Drizzle ORM + Neon PostgreSQL (HTTP driver; schema in `src/db/schema/`, migrations in `drizzle/`)
- Vitest + Testing Library for tests

## Commands
- `npm run dev`: dev server on :3000
- `npm run build`: production build (must pass before any commit)
- `npm test`: unit tests · `npm run typecheck` · `npm run lint`
- `npm run test:db`: all `*.integration.test.ts` against the real DB (throwaway workspaces, auto-cleaned)
- `npm run db:generate` → review SQL → `npm run db:migrate` · `npm run db:seed` · `npm run db:studio`

## Layout
- `src/app/(app)/`: routed modules sharing the sidebar shell (`layout.tsx`)
- `src/app/api/`: Route Handlers
- `src/components/ui/`: shadcn primitives (do not add business logic here)
- `src/components/layout/`: sidebar, top bar, mobile nav
- `src/components/shared/`: app-level reusable components (PageHeader, EmptyState, StatCard)
- `src/config/navigation.ts`: single source of truth for modules/routes
- `src/lib/env.ts`: Zod-validated server env (`server-only`)
- `src/server/`: data layer (server-only). Every function takes `workspaceId`; use `getCurrentWorkspace()` to get it
- `src/lib/validation/`, `src/lib/domain.ts`: Zod schemas and enum labels shared by forms and API
- `src/db/`: Drizzle client (`index.ts`, server-only), schema, health check
- `drizzle/`: generated SQL migrations (never edit an applied one)
- `scripts/`: migrate and seed (tooling)
- `docs/`: architecture, database, API, workflows, integrations, deployment

## Rules (mandatory)
1. Work phase by phase; wait for the user's approval between phases.
2. Inspect files before modifying them. Don't rewrite working code needlessly.
3. App code never reads `process.env` outside `src/lib/env.ts` (tooling in `scripts/`, `drizzle.config.ts` is the exception). Never import `@/lib/env` from a Client Component.
4. Never commit `.env*` files except `.env.example`. Never print secret values in logs, errors or API responses.
5. Validate every API input and every AI response with Zod.
6. Handle loading, empty, success and error states in every UI.
7. No fake data. Metrics come from the database; anything simulated must be labelled "Demo data".
8. Don't claim an integration works until it has been tested against the real service.
9. AI must not fabricate company facts; missing data is reported as missing.
10. No automatic mass outreach: drafts need human approval before sending.
11. With Cache Components, request-time reads (`cookies()`, `headers()`, `connection()`, `usePathname` on dynamic routes) must sit inside `<Suspense>`.
12. Run `npm run build`, `npm test` and `npm run lint` after each phase and fix errors before moving on.
13. Schema changes go through Drizzle migrations; every FK gets an index (enforced by `src/db/schema.test.ts`).
14. Every query is scoped by `workspace_id`, including joins; linking records checks they are in the same workspace. Other-workspace records are 404.
15. Multi-statement writes use `db.batch([...])` (one transaction) and write an activity entry with the change.
16. Route handlers use `handle()` from `src/server/http.ts` (it rethrows Next.js internal errors via `unstable_rethrow`).
17. Explain changes in beginner-friendly terms (the user is learning GTM engineering).

## Phase status
- [x] Phase 1: Foundation
- [x] Phase 2: Database (Neon + Drizzle)
- [x] Phase 3: Core app (dashboard, leads, companies, CRUD, CSV import)
- [ ] Phase 4: AI (provider abstraction, ICP, qualification, outreach)
- [ ] Phase 5: Automation (n8n)
- [ ] Phase 6: Integrations (Clay, HubSpot)
- [ ] Phase 7: Analytics and deployment

## Cloud sessions (Claude Code on the web)
- Use the `gtm-automation-engine` cloud environment: it allows the Neon hosts
  (`ep-super-sea-bbkniasz-pooler…` and `api.c-15.us-east-1.aws.neon.tech`, which the HTTP driver calls) and `ui.shadcn.com`.
- Node's fetch ignores HTTPS_PROXY by default there: prefix DB commands with `NODE_USE_ENV_PROXY=1`
  (e.g. `NODE_USE_ENV_PROXY=1 npm run db:migrate`). Not needed on a local machine.
