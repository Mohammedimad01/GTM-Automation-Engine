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
- `npm run test:db`: all `*.integration.test.ts` against the Neon **dev** branch (`TEST_DATABASE_URL`; aborts on production)
- `npm run db:generate` → review SQL → `npm run db:migrate` · `npm run db:seed` · `npm run db:studio`
- `npm run ai:smoke`: live check of configured AI providers (costs tokens) · `npm run n8n:build`: regenerate `/n8n` workflows
- Local AI without keys: `AI_PROVIDER=mock npm run dev` (dev only; `next start` refuses mock)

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
- `src/server/ai/`: provider abstraction; `src/server/automation/`: n8n runs/auth/idempotency
- `src/server/clay/`, `src/server/hubspot/`: integrations; `src/server/analytics.ts`: Analytics page data
- `src/proxy.ts` + `src/lib/auth/` + `src/server/auth.ts` + `src/components/auth/`: owner session and access control
- `n8n/`: generated, importable workflows (no secrets)
- `docs/`: architecture, database, API, workflows, integrations, deployment

## Rules (mandatory)
1. Work phase by phase; wait for the user's approval between phases.
2. Inspect files before modifying them. Don't rewrite working code needlessly.
3. App code never reads `process.env` outside `src/lib/env.ts` (exceptions: tooling in `scripts/`, `drizzle.config.ts`, and `src/proxy.ts`, which can't import the `server-only` env module and reads only `NODE_ENV`, `OWNER_PASSWORD`, `AUTH_SECRET`). Never import `@/lib/env` from a Client Component.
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
17. All AI calls go through `generateStructured()` (`src/server/ai`) with a Zod schema; never call a provider directly from business code. Deterministic rules (thresholds, exclusions, missing fields) live in code, not in prompts.
18. Never add a "send" operation for outreach: drafts are approved by a human and sent outside the app.
19. n8n-facing endpoints authenticate with the shared secret (start) or a per-run token (steps) and must stay idempotent. Regenerate workflow JSON with `npm run n8n:build`, never by hand.
20. Explain changes in beginner-friendly terms (the user is learning GTM engineering).
21. Access: visitors are read-only; every write and every paid/external call is owner-only. The policy lives in `src/lib/auth/session.ts` (`accessDecision`), is applied by `src/proxy.ts` and re-checked by `handle()`. New write controls go inside `<OwnerOnly>`; new server-side side effects that call paid APIs check `isOwner()`.
22. Never call paid or external services (AI, Clay, HubSpot) from tests; live checks need the user's approval and a budget. Production holds fictional demo data only.

## Databases (Neon branches)
| Branch | Id | Used by |
| --- | --- | --- |
| `main` (production) | `br-mute-cake-bbtmqz7r` | Deployment only. Its URL is NOT in `.env.local`. |
| `dev` | `br-ancient-wildflower-bb9smpks` | Local dev (`DATABASE_URL`) and integration tests (`TEST_DATABASE_URL`) |

- `npm run db:migrate` / `db:seed` print the target branch and refuse production unless run with `--production`.
- Integration tests use only `TEST_DATABASE_URL` and abort if `neon.branch_id` = `NEON_PRODUCTION_BRANCH_ID`.
- New migrations: apply and test on `dev` first; apply to `main` at deployment.

## Accelerated MVP roadmap
Goal: a working, demo-able GTM engine end to end. Working functionality over visual polish.

- [x] Phase 1: Foundation
- [x] Phase 2: Database (Neon + Drizzle)
- [x] Phase 3: Core app (dashboard, leads, companies, CRUD, CSV import)
- [x] **Phase 4+5 (combined): AI intelligence + automation**
  - ICP Builder (create/edit/activate; one active profile)
  - AI provider abstraction: OpenAI + Gemini, server-only, timeouts, token logging
  - Lead qualification (structured JSON, Zod-validated, history kept, input snapshot stored)
  - Outreach drafts (email, LinkedIn, follow-up) with edit/regenerate/approve/reject; never auto-send
  - n8n: authenticated (HMAC) webhooks, two importable workflows, idempotency, execution history
- [x] **Clay enrichment** (company enrichment verified live: 0.5 credit/company)
  - Manual + bulk company enrichment with confirmations, fill-empty-only by default, history and measured credits
  - Optional enrichment before qualification (`CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION`, per-run checkbox); failures never block qualification
  - Optional person enrichment (not yet verified live; never stores emails/phones)
  - Tests and demos use the fake Clay (`src/test/fake-clay.ts`, `npm run clay:fake`); never spend real credits without the user's approval
- [x] **Phase 6: HubSpot contact sync** (private app token in env; API 2026-09; verified live: create + update, no duplicate)
  - Connect/re-check/disconnect in Settings; status, account, history; `/crm` shows full history + field mapping
  - Sync only on explicit approval (lead page dialog); upsert by email (no duplicates), PATCH when linked; empty values never sent
  - Existing tables only: integrations, lead_external_links, integration_sync_logs (+ `crm_synced` activity)
  - Tests/demos use the fake HubSpot (`src/test/fake-hubspot.ts`, `npm run hubspot:fake`); never write to a real CRM without the user's approval
  - Apollo deferred
- [x] **Phase 7: MVP release preparation**
  - Audit; owner sign-in + read-only public demo (proxy + `handle()` + `<OwnerOnly>`), security headers, minimal public health
  - Analytics page from real data; Gemini verified live (thinking headroom, 60 s timeout, transient retry, quota message)
  - 12-step browser E2E (live Clay, Gemini, HubSpot), n8n re-verified on 2.35.7, UI sweep desktop/mobile
  - Docs: SETUP, DEPLOYMENT, SECURITY, TEST_REPORT, CASE_STUDY, DEMO_SCRIPT, diagrams, screenshots
  - Deployed on Vercel (https://gtm-automation-engine.vercel.app) with the Neon `main` branch; hosted n8n not set up yet (docs/DEPLOYMENT.md)
- Deferred (post-MVP): user accounts, roles and team members, `company_updated`/`company_deleted`
  activity types (skipped by decision; no migration), Apollo, text-search indexes,
  a UI toggle for auto-enrichment (needs a workspace settings column → migration).

## Cloud sessions (Claude Code on the web)
- Use the `gtm-automation-engine` cloud environment: it allows `api.c-15.us-east-1.aws.neon.tech`
  (the host Neon's HTTP driver calls for every branch in this project), the main endpoint host, `ui.shadcn.com`,
  `api.clay.com` (its key is a network secret injected by the proxy: the app needs `CLAY_API_KEY` set to any placeholder),
  `api.hubapi.com`, `developers.hubspot.com` and `generativelanguage.googleapis.com` (Gemini key: network secret in
  the `x-goog-api-key` header; the app needs `GEMINI_API_KEY` set to a placeholder).
- Node's fetch ignores HTTPS_PROXY by default there: prefix DB commands with `NODE_USE_ENV_PROXY=1`
  (e.g. `NODE_USE_ENV_PROXY=1 npm run db:migrate`). Not needed on a local machine.
