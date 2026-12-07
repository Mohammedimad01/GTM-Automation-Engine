# Workflows (n8n)

**Status:** planned for Phase 5.

Planned design:
- The app calls n8n through `N8N_WEBHOOK_BASE_URL`; n8n calls back to `/api/webhooks/n8n`.
- Both directions are signed with an HMAC-SHA256 of the raw body using `N8N_WEBHOOK_SECRET`, plus a timestamp to block replay.
- Every run is recorded in `workflow_executions` (status, duration, error).

Planned workflows: lead qualification, outreach draft generation, enrichment, CRM sync.
