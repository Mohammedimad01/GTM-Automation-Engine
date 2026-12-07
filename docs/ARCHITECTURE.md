# Architecture

## Overview

```
Browser ──► Next.js (Vercel)
              ├─ Server Components: render pages, query DB directly
              ├─ Route Handlers (/api/*): CRUD, CSV import, AI calls, webhooks
              └─ lib/: env, db (Drizzle), ai (provider abstraction), integrations
                     │            │                │                 │
                Neon Postgres   OpenAI/Gemini/Claude   n8n  ◄──►  HubSpot, Clay
```

## Principles

- **Server-first.** Pages are Server Components; data is fetched on the server. Client Components are used only for interactivity (forms, menus, charts).
- **Secrets stay on the server.** All env access goes through `src/lib/env.ts`, which imports `server-only`, so importing it from client code fails the build.
- **Validate at boundaries.** Zod validates env vars, API inputs, CSV rows, AI output and incoming webhooks.
- **No fake data.** Metrics render `—` until backed by real queries.
- **Cache Components.** `cacheComponents` is enabled: pages prerender a static shell, and request-time data streams in through `<Suspense>`.

## Folder structure

```
src/
  app/
    layout.tsx               Root HTML, fonts, dark theme
    not-found.tsx
    (app)/                   Route group: every page shares the app shell
      layout.tsx             Sidebar + top bar
      page.tsx               Dashboard  (/)
      leads/ companies/ icp/ qualification/ outreach/
      automations/ crm/ analytics/ settings/
    api/
      health/route.ts        GET /api/health
  components/
    ui/                      shadcn/ui primitives
    layout/                  AppSidebar, SidebarNav, MobileNav, Topbar, Brand
    shared/                  PageHeader, EmptyState, StatCard, ModulePlaceholder
  config/navigation.ts       Module registry (routes, icons, phases)
  db/
    index.ts                 Drizzle client (Neon HTTP driver, server-only)
    health.ts                Live connectivity check used by /api/health and Settings
    constants.ts             Default workspace slug
    schema/                  Tables, enums, relations (one file per domain)
  lib/
    env.ts                   Validated server env + integration status
    redact.ts                Strips credentials from error messages
    utils.ts                 cn() class merger
  test/                      Vitest setup
drizzle/                     Generated SQL migrations + snapshots
scripts/                     migrate.ts (transactional), seed.ts
```

Planned additions: `src/lib/ai/` in Phase 4, `src/lib/integrations/` in Phases 5–6.

## Design system

Tokens live in `src/app/globals.css` as CSS variables (shadcn convention) and are exposed to Tailwind through `@theme inline`. The app is dark-first: charcoal neutrals, white text, an indigo/violet `primary`, plus `success`/`warning`/`destructive` and five chart colors.
