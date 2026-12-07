# Test report: MVP release (Phase 7)

Date: 2026-12-07. Every result below was produced by running the check, not inferred. "Mocked" means a fake stands in for the external service; "Live" means the real service was called.

## Summary

| Check | Result | External services |
| --- | --- | --- |
| TypeScript (`npm run typecheck`) | ✅ 0 errors | – |
| ESLint (`npm run lint`) | ✅ 0 errors, 0 warnings | – |
| Unit tests (`npm test`) | ✅ 121 passed (100 integration tests skipped in this run) | Mocked (fake HTTP) |
| Database integration tests (`npm run test:db`) | ✅ 100 passed, 13 files, Neon **dev** branch | Mocked (fake Clay, fake HubSpot, scripted AI) |
| Production build (`npm run build`) | ✅ | – |
| API access-control checks (production build, HTTP) | ✅ all 19 checks in section 2 | – |
| Browser end-to-end GTM workflow (12 steps, Playwright) | ✅ 12/12 | **Live** Clay, Gemini, HubSpot; mock AI for drafts (see below) |
| Browser UI sweep (34 page loads, desktop + mobile, visitor + owner) | ✅ no errors, no overflow, no write controls for visitors | – |
| n8n workflows (real n8n 2.35.7) | ✅ 12/12 scenarios | Live n8n, mock AI |
| Client bundle secret scan | ✅ no secret values | – |
| Git history secret scan | ✅ only `.env.example` ever committed | – |

## 1. Mocked tests (automated, repeatable, no cost)

Run on every change. They never reach real Clay, HubSpot or AI providers (`src/test/setup.ts` removes those keys; suites inject fakes).

**Unit tests (`npm test`, 121)**: CSV parser and column mapping, normalization, Zod validation, AI provider request/response handling (OpenAI and Gemini with fake HTTP: headers, structured-output schema, thinking headroom, refusal, truncation), structured-output retry/repair/fallback, transient-error retry, qualification guardrails and thresholds, outreach channel rules, Clay mapping and client (pacing, retries, credit-safe POST), HubSpot mapping and client (auth errors, scopes, 429/5xx/network retries, daily-limit handling, conflict parsing), owner session tokens, access policy, login rate limit, env validation, UI components.

**Database integration tests (`npm run test:db`, 100)** on the Neon dev branch with throwaway workspaces:

| Area | What is proven |
| --- | --- |
| Schema | Constraints, cascades, `updated_at` triggers, every FK indexed |
| Leads, companies, import | CRUD, duplicates (409), transactions, activity in the same batch, workspace isolation |
| ICP, qualification, outreach | One active ICP, validated AI results saved with input snapshot, exclusion caps, human approval enforced by the database |
| Automation | Run claims, idempotency keys, duplicate deliveries, per-run tokens, timeouts, isolation |
| Clay (fake API) | Fill-empty-only, overwrite, duplicate-run prevention, bulk, failures, credits, history, enrichment before qualification |
| HubSpot (fake API) | Connect/invalid token, create, update, match existing by email, concurrent syncs, missing email, failed sync + retry, deleted-contact recovery, isolation, history |
| Analytics | Exact aggregates per workspace, zeros for an empty workspace. This test found a bug (HubSpot "contacts linked" always 0), fixed |

## 2. API access-control checks (production build)

`next build` + `next start` with `OWNER_PASSWORD`/`AUTH_SECRET` set, requests made with curl:

| Request | Expected | Result |
| --- | --- | --- |
| Visitor GET `/leads`, `/analytics`, `/api/leads` | 200 | ✅ 200 |
| Visitor GET `/settings` | redirect to `/login` | ✅ 307 → `/login?next=%2Fsettings` |
| Visitor GET `/api/enrichments/clay`, `/api/integrations/hubspot` | 401 | ✅ 401 |
| Visitor POST `/api/companies`, DELETE `/api/leads/:id` | 401 | ✅ 401 |
| Public `/api/health` | status only | ✅ `{status, time, database:{status}}` |
| Security headers | present | ✅ nosniff, DENY, referrer policy, HSTS; no `X-Powered-By` |
| Wrong password / cross-site login | 401 / 403 | ✅ 401 / 403 |
| 6th wrong password from one IP | 429 | ✅ 429 (after 5 × 401) |
| Correct password | 200 + httpOnly cookie | ✅ |
| Owner GET `/settings`, `/api/integrations/hubspot` | 200 | ✅ |
| Owner POST invalid body | 400 (auth passed, validation failed) | ✅ 400 |
| Forged session cookie | 401 | ✅ 401 |

## 3. Live integration tests (real services, run once with approval)

| Service | Test | Result |
| --- | --- | --- |
| **Gemini** (free-tier key) | `npm run ai:smoke -- gemini` | ✅ Score 70; missing company size and business traits reported as unknown, not matches |
| **Gemini** | In-app qualification (E2E step 5) | ✅ 95 / High fit, 6 criteria with evidence, 3 missing fields listed; 11–24 s |
| **Gemini** | In-app outreach generation | ⚠️ Not completed: free tier quota (20 requests/day) exhausted. Request format verified live (200 with the app's JSON schema) |
| **Clay** | Enrich Company on a real public company (Personio) | ✅ 7 fields filled (industry, employees, city, country, website, description, LinkedIn); 0.5 credit |
| **HubSpot** | Sync approved prospect (E2E step 10) | ✅ Contact created; verified in HubSpot by email: exactly 1 contact, correct fields; then deleted |
| **n8n** 2.35.7 | 12 workflow scenarios | ✅ see [WORKFLOWS.md](WORKFLOWS.md#re-verification-for-the-release-2026-12-07-real-n8n-2357-local) (AI step mocked) |

Earlier phases verified separately: Clay on two companies (Phase 6 prep), HubSpot create + update without duplicate (Phase 6).

## 4. End-to-end GTM workflow (browser, Playwright, dev branch)

| # | Step | Result | Mode |
| --- | --- | --- | --- |
| 1 | Add company (name + domain only) | ✅ | UI |
| 2 | Add prospect linked to it | ✅ | UI |
| 3 | Enrich company with Clay (confirmation dialog shows ≈0.5 credit) | ✅ 7 fields filled | **Live Clay** |
| 4 | Configure and activate an ICP | ✅ | UI |
| 5 | Qualify with AI | ✅ 95/100 High fit | **Live Gemini** |
| 6 | Review score, reasoning, criteria, missing info | ✅ | UI |
| 7 | Generate outreach draft | ✅ | Mock AI (labelled in the UI) |
| 8 | Edit the draft | ✅ "Draft saved" | UI |
| 9 | Approve the draft | ✅ | UI |
| 10 | Sync to HubSpot (approval dialog lists the exact properties) | ✅ contact created | **Live HubSpot** |
| 11 | Verify the contact in HubSpot | ✅ 1 contact, correct fields | **Live HubSpot** |
| 12 | Activity, CRM history, analytics | ✅ all steps recorded | UI |

No browser console errors during the run.

## 5. UI sweep

34 page loads on the production build: 11 pages as a desktop visitor, 11 as a mobile visitor (iPhone 13), 12 as the signed-in owner (including Settings). Checked: HTTP status, console errors, horizontal overflow, and that no write control is rendered for visitors. Result: no issues after fixing one mobile overflow (HubSpot scope names on the CRM page).

## 6. Defects found by testing and fixed in this release

| Found by | Defect | Fix |
| --- | --- | --- |
| Audit | No authentication: anyone could write, spend Clay credits, call AI, sync to HubSpot | Read-only visitors + owner sign-in (proxy + route handler checks) |
| Audit | Public `/api/health` exposed DB version, table/migration counts, integration list | Status only for the public |
| Audit | Analytics page was a placeholder | Real analytics from the database |
| DB test | "HubSpot contacts linked" always 0 (Drizzle leaves column names unqualified inside a select-list subquery) | Explicit qualified SQL; other subqueries checked |
| Live Gemini | Thinking tokens used the whole output budget → truncated JSON (`MAX_TOKENS`) | Thinking headroom + `thinkingLevel: low`; same headroom for OpenAI reasoning models |
| Live Gemini | 30 s timeout too short (real call 24 s) | Default 60 s; `maxDuration` on long routes |
| Live Gemini | One transient 503 failed the whole request | One retry on the same provider for 429/5xx |
| Live Gemini | Daily quota shown as "try again shortly" | Clear "quota exhausted" message |
| UI sweep | Mobile overflow on the CRM page | Wrapping scope list |

## Not tested / known gaps

- OpenAI provider: unit-tested only (no key).
- Gemini outreach generation end to end in the app (quota); the draft UI flow was tested with the mock provider.
- Clay person enrichment: implemented, never run live.
- Hosted n8n and Vercel: the deployment itself is not done yet (see [DEPLOYMENT.md](DEPLOYMENT.md)); n8n was tested on a local instance.
- Load/performance testing: not done.
