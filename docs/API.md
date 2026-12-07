# API

All endpoints are Next.js Route Handlers under `src/app/api`. Inputs are validated with Zod. Errors return `{ status: "error", message }` with an appropriate HTTP status. Responses never contain secret values.

## `GET /api/health`

Runs a real query against the database and reports which integrations have credentials present.

```json
{
  "status": "ok",
  "time": "2026-12-07T06:00:00.000Z",
  "database": {
    "status": "connected",
    "latencyMs": 41,
    "database": "neondb",
    "serverVersion": "17.12",
    "tableCount": 14,
    "appliedMigrations": 2
  },
  "integrations": [
    { "key": "database", "configured": false, "phase": 2 },
    { "key": "ai", "configured": false, "phase": 4 }
  ]
}
```

`database.status` is `connected`, `not_configured` or `error` (with a redacted `message`).
`integrations[].configured: true` means the variables are set, not that the connection was tested.

| HTTP | Meaning |
| --- | --- |
| 200 | Healthy, or database not configured yet |
| 503 | Database configured but the query failed (`status: "degraded"`) |
| 500 | An environment variable is present but invalid |

Planned: `/api/leads`, `/api/companies`, `/api/leads/import`, `/api/icp-profiles`, `/api/qualify`, `/api/outreach`, `/api/webhooks/n8n`, `/api/crm/hubspot/sync`.
