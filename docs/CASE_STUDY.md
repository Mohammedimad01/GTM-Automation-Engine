# Case study: GTM Automation Engine

A portfolio project in GTM (go-to-market) engineering: a working B2B prospecting system that takes a prospect from "a name and a company" to "a qualified, CRM-ready contact with an approved first message", with every automated step visible, reversible where possible, and checked by a human before anything leaves the system.

All results quoted here come from tests run on 2026-12-07 ([TEST_REPORT.md](TEST_REPORT.md)). No business outcomes (pipeline, reply rates, time saved) are claimed: the system has not been used by a sales team yet.

## 1. Business problem

Outbound B2B teams repeat the same manual loop for every prospect:

1. Research the company (industry, size, location, what it does).
2. Decide whether it fits the Ideal Customer Profile (ICP).
3. Write a personalized first message.
4. Copy the contact into the CRM, without creating a duplicate.

Done by hand this is slow and inconsistent. Done by naive automation it creates new problems: invented "facts" in AI output, messages sent without review, duplicate CRM records, and enrichment credits or API quotas spent without anyone noticing.

## 2. Solution

One application that runs the loop, with explicit rules about what is automated and what needs a person:

| Step | Automated | Human control |
| --- | --- | --- |
| Company research | Clay Enrich Company fills **empty** fields | Confirmation with the credit cost; manual values are never overwritten unless asked |
| ICP fit | AI scores the prospect against the active ICP; deterministic rules cap excluded segments | Score, reasoning, criteria and missing data are shown; every run is kept |
| First message | AI drafts email / LinkedIn / follow-up from data on record | Draft must be edited/approved; the app has **no send function** |
| CRM | Upsert to HubSpot keyed by email | Explicit approval per lead; empty values never overwrite CRM data |
| Orchestration | n8n workflows for qualification and drafting | Same approval gates apply |

## 3. Architecture

```mermaid
flowchart LR
  B[Browser] --> P[proxy.ts: read-only visitors, owner writes]
  P --> N[Next.js 16 on Vercel: pages + /api]
  N --> D[(Neon PostgreSQL)]
  N --> AI[Gemini / OpenAI]
  N --> C[Clay]
  N --> H[HubSpot]
  N <--> W[n8n]
```

- **Server-first Next.js 16** (App Router, Cache Components). Pages read data on the server; the browser only calls the app's own API. All third-party calls and secrets stay on the server.
- **A workspace-scoped data layer** (`src/server/*`): every query takes a `workspaceId`; multi-statement writes run in one transaction together with an activity record.
- **Integrations behind narrow clients** (`src/server/ai`, `clay`, `hubspot`, `automation`), each with its own retry and failure policy.
- **Access model for a public portfolio deployment:** visitors browse a read-only demo; the owner signs in to change data or trigger anything that costs money.

Diagrams: [ARCHITECTURE.md](ARCHITECTURE.md) (system and GTM workflow), [DATABASE.md](DATABASE.md) (entity relationships).

## 4. Technology stack

Next.js 16 (App Router, Cache Components) · React 19 · TypeScript (strict) · Tailwind CSS v4 + shadcn/ui · Zod · Drizzle ORM · Neon PostgreSQL · Gemini / OpenAI (provider abstraction) · Clay Public API · HubSpot CRM API (2026-09) · n8n · Vitest · Playwright · Vercel.

## 5. Automation workflows (n8n)

Two importable workflows ([WORKFLOWS.md](WORKFLOWS.md)):

- **Automated Lead Qualification:** validate input → start run → read lead and active ICP → AI qualification (the app validates and saves) → report result.
- **Personalized Outreach Generation:** validate → start run → read prospect and qualification → generate and save a draft → respond "awaiting human approval".

Design choices:
- **n8n orchestrates, the app owns data and AI.** n8n holds no database credentials or AI keys.
- **Authentication in both directions:** a header token for app → n8n; a shared secret to start a run, then a per-run token (hashed, bound to one workspace and lead, expiring) for every step.
- **Idempotency everywhere:** deterministic run ids, atomic step claims, stored step results. Duplicate webhook deliveries return `duplicate: true` instead of a second AI call.
- **Failures are data:** the failing node and a readable reason are stored with the run.

Verified on a real n8n 2.35.7 instance: 12 scenarios including wrong token, invalid input, redirect attempt, duplicate delivery, business failure and n8n being down.

## 6. AI implementation

- **One entry point**, `generateStructured()`: JSON Schema generated from a Zod contract, provider call with timeout, Zod validation of the answer, one repair attempt with the validation errors, one retry on transient errors, fallback provider on outages, a log line per call (provider, model, latency, tokens; never prompts or keys).
- **Rules live in code, not in prompts:** score thresholds and categories, exclusion caps, and the list of missing fields are computed deterministically and merged with the model's output.
- **No invented facts:** the prompt allows only the supplied data; every criterion carries a basis (*verified* / *assumption* / *missing*) and evidence. The exact model input is stored with each result (`input_snapshot`).
- **Third-party facts are labelled:** Clay data reaches the model as `thirdPartyData` with its source and date.

Live result (Gemini): a prospect at a Clay-enriched company scored 95 (High fit) with six evidenced criteria; fields that were not on record were listed as missing rather than assumed.

## 7. Database design

14 tables in Neon PostgreSQL, every business table under a **workspace** (tenant boundary). Highlights ([DATABASE.md](DATABASE.md)):

- Append-only histories: qualification results, enrichment runs, CRM sync attempts, workflow executions, activities.
- The database enforces business rules: one active ICP per workspace (partial unique index); an approved draft must have an approval time (check constraint); email unique per workspace, case-insensitive.
- Links to external systems (`lead_external_links`) are unique in both directions, which is what makes "update instead of duplicate" safe.
- Migrations are transactional; scripts refuse to touch the production branch unless told explicitly.

## 8. External integrations

| Integration | How it's made safe |
| --- | --- |
| **Clay** (enrichment) | Credit-spending calls need a confirmation; starting a run is never retried on 5xx (a retry could spend twice); one company can't be enriched twice at once (transactional advisory lock); credits measured from the balance before/after each run |
| **HubSpot** (CRM) | Private app with two scopes; upsert by email so retries and existing contacts never create duplicates; per-lead approval; every attempt logged with HubSpot's reason on failure |
| **Gemini / OpenAI** (AI) | Server-side keys, validated structured output, retries and fallback, quota errors reported as such |
| **n8n** (orchestration) | Token auth both ways, per-run tokens, idempotent steps |

## 9. Engineering challenges

- **Thinking models and output budgets.** The first live Gemini qualification failed with `MAX_TOKENS`: Gemini 3.x spends "thinking" tokens from the same budget as the answer. Fix: a separate allowance for thinking plus a low thinking level (verified against the live API), and the same allowance for OpenAI reasoning models.
- **Free-tier quotas.** The test key allowed 20 generate requests a day. The app originally said "try again shortly"; it now reports an exhausted quota, and the deployment guide requires a paid key for a public demo.
- **An ORM edge case.** Drizzle doesn't qualify column names inside a select-list subquery, so a correlated count compared a column with itself and always returned 0. A database test caught it; the SQL generated in every similar place was inspected.
- **Never spending credits twice.** Network errors after a "start enrichment" request are ambiguous (did it run?). The client never retries that call on 5xx/network errors; duplicates are prevented before the call with a database claim.
- **A public demo with real integrations.** The app had no authentication. It now serves a read-only demo with an owner sign-in, enforced in the request proxy and again in every route handler, with the UI hiding controls visitors can't use.

## 10. Testing methodology

- **Unit tests** (121) with fake HTTP for every external client.
- **Database integration tests** (100) on a dedicated Neon dev branch, in throwaway workspaces, including workspace-isolation checks for every module. They refuse to run against production.
- **Fakes for paid services** (Clay, HubSpot) with the response shapes observed from the real APIs, also runnable as local servers for demos.
- **Live tests only with approval** and a budget: Clay credits, HubSpot test contacts (deleted afterwards), AI calls.
- **Browser tests** (Playwright) of the full 12-step workflow and a UI sweep on desktop and mobile.
- **Security checks** against a production build: access control, session forgery, cross-site requests, rate limiting, headers, bundle and git-history secret scans.

## 11. Verified outcomes

What the tests show the system does today:

- The full GTM sequence works end to end in the browser: add company → add prospect → live Clay enrichment (7 fields filled) → ICP → live Gemini qualification (95/100 with evidence) → draft → edit → approve → live HubSpot sync → contact verified in HubSpot → complete activity and integration history.
- HubSpot sync created one contact and, on re-sync, updated the same contact (no duplicate), verified from HubSpot's side.
- n8n workflows run end to end on a real n8n instance with authentication, idempotency and failure reporting.
- Visitors can read the demo but cannot change data or trigger paid calls; no secrets reach the browser bundle.

Known limits are listed in [the README](../README.md#limitations).
