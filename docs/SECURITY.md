# Security

How the GTM Automation Engine protects data, credentials and paid integrations, and what it does **not** protect against yet. Audited during the Phase 7 release review (2026-12-07).

## Access model

The public deployment is a **read-only demo with an owner login**:

| Who | Can do |
| --- | --- |
| Visitor (no session) | Read pages and read-only APIs (leads, companies, ICPs, qualification history, drafts, analytics, workflow history) |
| Owner (signed in) | Everything: create/edit/delete, CSV import, AI qualification and outreach, Clay enrichment, HubSpot sync, n8n triggers, Settings |
| n8n | Only `/api/automation/*`, authenticated with the shared secret (start) and a per-run token (steps) |

Because visitors can read everything, **production must contain only fictional demo data** (no real prospects, emails or phone numbers).

### How it is enforced

1. **`src/proxy.ts`** (Next.js 16 Proxy, runs before every request):
   - visitors' non-GET API requests → `401 owner_required`
   - owner-only reads (`/api/enrichments/clay*`, `/api/integrations/*`) → `401`
   - `/settings` → redirect to `/login`
   - cross-site state-changing requests (browser `Origin` ≠ host) → `403`
2. **`handle()`** in `src/server/http.ts` re-checks the same policy inside every route handler (defence in depth: a proxy misconfiguration can't open write endpoints).
3. **Server Components** skip owner-only side effects for visitors (e.g. they don't call Clay to finalize runs), and `<OwnerOnly>` hides write controls. The UI hiding is a convenience; the server is the enforcement point.

### Owner session

- `OWNER_PASSWORD` (≥ 12 chars) and `AUTH_SECRET` (≥ 32 chars) are server env vars. Setting only one is a startup error.
- Login (`POST /api/auth/login`) compares the password in constant time and sets `gtm_owner`: a stateless `v1.<expiry>.<HMAC-SHA256>` token. The cookie is `httpOnly`, `SameSite=Lax`, `Secure` in production, and expires after 7 days. Rotating `AUTH_SECRET` signs everyone out.
- Fail-closed: in production without both variables the app is **read-only for everyone**. Only outside production with neither variable set is everyone treated as the owner (local development and tests).
- Login is rate limited: 5 attempts per 15 minutes per client IP (`x-forwarded-for`, set by Vercel), plus a 750 ms delay per failure. The limiter is in memory **per server instance**; add a Vercel Firewall rate-limit rule on `/api/auth/login` for a global limit.

Verified against a production build: visitor GET pages and lists → 200; visitor POST, DELETE and owner-only reads → 401; `/settings` → 307 to `/login`; forged cookie → 401; cross-site login → 403; 6th wrong password → 429; owner session → 200; cookie `httpOnly`.

## Secrets

| Secret | Where it lives | Never |
| --- | --- | --- |
| `DATABASE_URL` | Server env | In git, logs (redacted), API responses |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | Server env | Sent to the browser; prompts and keys are not logged |
| `CLAY_API_KEY` | Server env | Returned by any API (only the balance number is) |
| `HUBSPOT_ACCESS_TOKEN` | Server env (private app token) | Stored in the database (`integrations.encrypted_credentials` stays null) |
| `N8N_WEBHOOK_SECRET` | App env + n8n credentials | In workflow JSON (credentials are referenced by name) |
| `OWNER_PASSWORD`, `AUTH_SECRET` | Server env | Anywhere else |

- `src/lib/env.ts` imports `server-only`: importing it from a Client Component fails the build.
- `redactSecrets()` strips connection strings, bearer tokens and key-shaped strings from every logged or stored error message.
- Git history scanned (2026-12-07): only `.env.example` was ever committed; key-shaped matches are deliberate fakes in tests.
- The production client bundle was scanned for the server variable names and key patterns (see the test report).

## Input handling

- **Validation:** every API body and query is parsed with Zod (`.strict()` rejects unknown fields). AI output is validated with Zod before it is saved.
- **SQL injection:** all queries use Drizzle's query builder or parameterized `sql` templates. The only `sql.raw` (`src/server/clay/person.ts`) inserts a column name from a fixed whitelist.
- **CSV upload:** owner only, 5 MB limit, parsed in memory by a dependency-free parser (no formula evaluation, nothing executed), each row validated with the same Zod schema as the form, all-or-nothing transaction.
- **XSS:** React escapes all output; no `dangerouslySetInnerHTML`.
- **Open redirect:** the login `next` parameter only accepts same-site relative paths.

## Workspace isolation

Every query takes a `workspaceId` (joins included); other workspaces' records are 404. Integration tests create two workspaces and assert that B can't read, change, link to or count A's data (leads, companies, ICPs, qualification, outreach, automation, Clay, HubSpot, analytics).

## Webhooks (n8n)

- App → n8n: `X-GTM-Webhook-Token` header (n8n Header Auth). Wrong token → 403 (verified on n8n 2.35.7).
- n8n → app: `Bearer N8N_WEBHOOK_SECRET` (constant-time compare) to start a run, then a per-run random token (stored as SHA-256, bound to the run's workspace and lead, expires in 30 minutes).
- The app URL is a constant in the workflow; a payload with another `callbackBaseUrl` is rejected (no credential exfiltration).
- Every step is idempotent (duplicate deliveries return `duplicate: true`).

## CRM and enrichment credentials

- HubSpot: private app with only `crm.objects.contacts.read` and `crm.objects.contacts.write`. Sync requires the owner and an explicit confirmation per lead.
- Clay: credit-spending calls require the owner and an explicit confirmation (or the auto-enrich setting the owner enables). Starting a run is never retried on 5xx (no double spend).

## HTTP headers

`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation off), `Strict-Transport-Security`. `X-Powered-By` is disabled.

## Known limitations (accepted for the MVP)

- **Single owner, shared password.** No user accounts, roles or per-user audit trail; activity entries are not attributed to a person.
- **Rate limiting is per instance** (login only). Expensive endpoints are owner-only rather than rate limited. Use Vercel Firewall rules for global limits.
- **No Content-Security-Policy** yet (Next.js inline scripts need nonces; planned).
- **Public read access shows all demo data**, including names and emails: never load real prospect data into the public deployment.
- **`/api/health`** is public but returns only `{ status, database.status }`; details require the owner session.
