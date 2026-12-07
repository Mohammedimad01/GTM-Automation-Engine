# API

All endpoints are Next.js Route Handlers under `src/app/api`. Inputs are validated with Zod. Errors return `{ status: "error", message }` with an appropriate HTTP status. Responses never contain secret values.

## `GET /api/health`

Liveness check plus which integrations have credentials present.

```json
{
  "status": "ok",
  "time": "2026-12-07T06:00:00.000Z",
  "integrations": [
    { "key": "database", "configured": false, "phase": 2 },
    { "key": "ai", "configured": false, "phase": 4 }
  ]
}
```

`configured: true` means the variables are set, not that the connection was tested. Returns `500` if an environment variable is present but invalid.

Planned: `/api/leads`, `/api/companies`, `/api/leads/import`, `/api/icp-profiles`, `/api/qualify`, `/api/outreach`, `/api/webhooks/n8n`, `/api/crm/hubspot/sync`.
