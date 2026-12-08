# Architecture

## Overview

```mermaid
flowchart LR
  subgraph Browser
    V[Visitor: read-only]
    O[Owner: signed in]
  end
  subgraph Vercel["Next.js 16 on Vercel"]
    P[proxy.ts<br/>access policy]
    RSC[Server Components<br/>pages, reads]
    API["Route Handlers /api/*<br/>Zod validation, handle()"]
    DAL[src/server/*<br/>workspace-scoped data layer]
    AI[src/server/ai<br/>generateStructured]
  end
  DB[(Neon PostgreSQL<br/>main = prod, dev = dev/tests)]
  LLM[Gemini / OpenAI]
  CLAY[Clay Public API<br/>Enrich Company / Person]
  HS[HubSpot CRM API 2026-09]
  N8N[n8n<br/>2 workflows]

  V --> P
  O --> P
  P --> RSC
  P --> API
  RSC --> DAL
  API --> DAL
  DAL --> DB
  DAL --> AI --> LLM
  DAL --> CLAY
  DAL --> HS
  API -- "trigger webhook (X-GTM-Webhook-Token)" --> N8N
  N8N -- "/api/automation/* (secret, per-run token)" --> API
```

Every external call is made by the server; the browser only talks to the app. Secrets live in server environment variables.

## GTM workflow

```mermaid
flowchart TD
  A[Add company / import CSV] --> B[Add prospect]
  B --> C{Company data<br/>missing?}
  C -- yes, owner confirms --> D[Clay Enrich Company<br/>fill empty fields, keep manual values]
  C -- no --> E
  D --> E[Active ICP]
  E --> F[AI qualification<br/>Zod-validated score, criteria, missing info]
  F --> G[Review score and reasoning<br/>history kept]
  G --> H[Generate outreach draft<br/>email / LinkedIn / follow-up]
  H --> I[Edit draft]
  I --> J[Approve draft<br/>human in the loop]
  J --> K[Sync to HubSpot<br/>owner confirms, upsert by email]
  K --> L[Activity + integration history<br/>analytics]
  F -. "n8n: Automated Lead Qualification" .-> F
  H -. "n8n: Personalized Outreach Generation" .-> H
```

The app never sends messages: approved drafts are copied or opened in the user's email client.

## Access control

Visitors get a read-only demo; the owner signs in to change anything (see [SECURITY.md](SECURITY.md)). `src/proxy.ts` applies the policy to every request, `handle()` re-checks it in every route handler, and `<OwnerOnly>` hides write controls in the UI. n8n endpoints keep their own token authentication.

## Principles

- **Server-first.** Pages are Server Components; data is fetched on the server. Client Components are used only for interactivity (forms, menus, charts).
- **Secrets stay on the server.** All env access goes through `src/lib/env.ts`, which imports `server-only`, so importing it from client code fails the build.
- **Validate at boundaries.** Zod validates env vars, API inputs, CSV rows, AI output and incoming webhooks.
- **No fake data.** Metrics come from real queries; with no data a page shows an explicit empty state ("No data", "Not set").
- **Cache Components.** `cacheComponents` is enabled: pages prerender a static shell, and request-time data streams in through `<Suspense>`.

## Request flow (Phase 3)

```
Browser
  ├─ Pages (Server Components) ──────────────┐
  │    read data directly, inside <Suspense>  │
  └─ Client components (forms, dialogs) ──► /api/* Route Handlers
                                              │  Zod validation, error envelope
                                              ▼
                              src/server/*  (data layer, server-only)
                                getCurrentWorkspace() → every query takes workspaceId
                                db.batch([...]) = one transaction (write + activity)
                                              ▼
                                       Neon PostgreSQL
```

- **Reads** happen in Server Components, which call `src/server/*` directly (no HTTP hop). Pages render a static shell instantly; data components sit in `<Suspense>` with skeleton fallbacks (required by Cache Components).
- **Writes** go through the REST API from client components, then `router.refresh()` re-renders the server data. The same API is usable by n8n and other clients later.
- **Lists are URL-driven:** search, filters, sort and page live in the query string, so views are shareable and survive refresh.
- **Validation is shared:** the same Zod schemas (`src/lib/validation`) give instant feedback in forms and are enforced again by the API. Database constraints are the final guard, and their errors are translated into friendly messages (`src/server/errors.ts`).

## Workspace isolation

1. `getCurrentWorkspace()` (`src/server/workspace.ts`) decides the workspace for the request. Today it returns the seeded `default` workspace; with authentication only this function changes.
2. Every data function takes `workspaceId` and filters on it, including joins (`companies.workspace_id = …` on every company join), so even a bad cross-workspace link in the database can't leak names or counts.
3. Linking a lead to a company checks the company is in the same workspace (the FK alone only proves it exists).
4. Records in other workspaces are "not found" (404).
5. Integration tests (`src/server/*.integration.test.ts`) create two throwaway workspaces and assert that B can't read, list, update, delete, link to or count A's data.

## Transactions

The Neon HTTP driver has no interactive transactions, so writes use `db.batch([...])`, which runs all statements in one transaction. A lead and its activity entry are saved together; a CSV import (companies + leads + updates + activity) is all-or-nothing. IDs are generated in the app (UUIDv7), so rows created in the same batch can reference each other.

## AI layer (Phase 4)

```
qualification.ts / outreach.ts (business logic, prompts, guardrails)
        │ generateStructured({ schema, prompt, … })
        ▼
src/server/ai/index.ts: JSON Schema from Zod · timeout · validate · repair once · fallback · log usage
        │ AiProvider.complete()
        ▼
OpenAiProvider | GeminiProvider | MockProvider (tests/demos only)
```

- Contracts (`src/lib/qualification.ts`, `src/lib/outreach.ts`) are Zod schemas shared by the server (validation) and the UI (types).
- Deterministic guardrails sit outside the model: category thresholds, exclusion caps, detected missing fields, channel length rules.
- Every qualification stores the exact input sent to the model (`input_snapshot`) and its provider/model/prompt version. History is append-only.

## Automation (Phase 5)

n8n orchestrates; the app owns data and AI. n8n calls narrow, token-authenticated endpoints (`/api/automation/runs/...`), each scoped to one run (= one workspace + one lead). Runs live in `workflow_executions`; idempotency comes from deterministic run ids (UUIDv5) and atomic per-step claims. Details: [WORKFLOWS.md](WORKFLOWS.md).

## Folder structure

```
src/
  app/
    layout.tsx               Root HTML, fonts (Inter, Geist Mono), light theme
    not-found.tsx
    (app)/                   Route group: every page shares the app shell
      layout.tsx             Sidebar + top bar
      page.tsx               Dashboard  (/)
      leads/ companies/ icp/ qualification/ outreach/
      automations/ crm/ analytics/ settings/
    (app)/leads/import/      CSV import wizard page
    (app)/leads/[id]/        Lead detail
    (app)/companies/[id]/    Company profile
    (app)/error.tsx, not-found.tsx   In-shell error / 404
    api/
      health/route.ts        GET /api/health
      leads/, leads/[id]/    Lead CRUD
      companies/, companies/[id]/   Company CRUD
      import/csv/            CSV import (multipart)
      dashboard/             Live metrics
  server/                    Data layer (server-only): workspace, leads, companies,
                             import, dashboard, analytics, activities, icp, qualification,
                             outreach, auth, errors, http helpers
    ai/                      Provider abstraction (OpenAI, Gemini, mock) + structured output
    automation/              n8n runs, auth, idempotency, workflow definitions
    clay/                    Clay client (pacing, retries), company/person enrichment, history, credits
    hubspot/                 HubSpot client (2026-09 API, retries), connection, approved contact sync, history
  components/
    ui/                      shadcn/ui primitives (+ dialog, alert-dialog, dropdown, select, toaster)
    leads/, companies/, import/, dashboard/   Feature components
    clay/                    Enrich buttons + confirmations, bulk dialog, enrichment history
    hubspot/                 Connection actions, lead sync + approval dialog, sync history
    layout/                  AppSidebar, SidebarNav, MobileNav, Topbar, Brand
    auth/                    OwnerProvider, <OwnerOnly>, access badge (owner vs read-only)
    shared/                  PageHeader, EmptyState, ErrorState, StatCard, ListToolbar,
                             Pagination, ConfirmDialog, FormField, badges, ActivityList…
  config/navigation.ts       Module registry (routes, icons, phases)
  db/
    index.ts                 Drizzle client (Neon HTTP driver, server-only)
    health.ts                Live connectivity check used by /api/health and Settings
    constants.ts             Default workspace slug
    schema/                  Tables, enums, relations (one file per domain)
  lib/
    domain.ts                Enum values + labels shared by client and server
    validation/              Zod schemas (leads, companies, import)
    import/                  CSV field mapping + row validation (shared)
    csv.ts                   Dependency-free CSV parser
    normalize.ts             Email/domain/URL normalization
    clay.ts                  Clay field mapping, fill-empty plan, missing-data rules (shared)
    hubspot.ts               Lead → HubSpot contact mapping, sync-state rules (shared)
    auth/session.ts          Owner session token, access policy, login rate limit (no framework imports)
    api-client.ts            Browser fetch helper
    env.ts                   Validated server env + integration status
    redact.ts                Strips credentials from error messages
    utils.ts                 cn() class merger
  proxy.ts                   Request gate: read-only visitors, owner writes, cross-site write block
  test/                      Vitest setup, DB guard, fake Clay and fake HubSpot APIs
drizzle/                     Generated SQL migrations + snapshots
n8n/                         Importable n8n workflows (generated by scripts/n8n/build-workflows.mjs)
scripts/                     migrate.ts (transactional), seed.ts, ai-smoke.ts, fake Clay/HubSpot servers, n8n builder
```

## Design system

Tokens live in `src/app/globals.css` as CSS variables (shadcn convention) and are exposed to Tailwind through `@theme inline`. The theme is light and takes its colour system from Stripe's design language: deep navy ink (`#0d253d`) on white cards over a cool off-white canvas (`#f6f9fc`), electric indigo (`#533afd`) reserved for primary actions, links and the active navigation item, `#e3e8ee` hairline borders, a subtle navy-tinted card shadow, pill-shaped buttons and tags, 12 px cards and 6 px inputs. Page titles use a light (300) weight with tight tracking, and table numbers use tabular figures. Inter replaces the reference's proprietary font. Success, warning and destructive colours are accessible additions (WCAG AA on white).
