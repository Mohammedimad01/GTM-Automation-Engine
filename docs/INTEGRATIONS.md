# Integrations

| Integration | Purpose | Env vars | Phase | Status |
| --- | --- | --- | --- | --- |
| Neon PostgreSQL | Primary database | `DATABASE_URL` | 2 | **Working**: migrations applied, live query and integration tests pass |
| OpenAI / Gemini / Claude | Qualification and outreach | `AI_PROVIDER`, provider key | 4 | Not started |
| n8n | Workflow automation | `N8N_WEBHOOK_BASE_URL`, `N8N_WEBHOOK_SECRET` | 5 | Not started |
| HubSpot | CRM contact sync | `HUBSPOT_ACCESS_TOKEN` (private app) | 6 | Not started |
| Clay | Enrichment | `CLAY_API_KEY` | 6 | Not started |
| Apollo.io | Sourcing (where authorized) | `APOLLO_API_KEY` | 6 | Not started |

The Settings page and `GET /api/health` show whether each integration's credentials are present. An integration is only marked working in this document after it has been tested against the live service.
