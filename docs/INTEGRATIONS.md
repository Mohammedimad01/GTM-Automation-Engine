# Integrations

| Integration | Purpose | Env vars | Status |
| --- | --- | --- | --- |
| Neon PostgreSQL | Primary database (`main` = production, `dev` = development/tests) | `DATABASE_URL`, `TEST_DATABASE_URL` | **Working**: migrations, live queries and integration tests pass on `dev` |
| OpenAI | Qualification and outreach (Structured Outputs) | `OPENAI_API_KEY`, `OPENAI_MODEL` | **Implemented, not yet verified live**: request/response handling unit-tested with mocked HTTP; no API key in the build environment |
| Google Gemini | Qualification and outreach (JSON Schema output) | `GEMINI_API_KEY`, `GEMINI_MODEL` | **Implemented, not yet verified live**: same as above |
| Mock AI provider | Deterministic offline provider for tests and keyless demos | `AI_PROVIDER=mock` | Working; **refused in production**; results are labelled "Mock AI · deterministic test output" |
| n8n | Workflow automation | `N8N_WEBHOOK_BASE_URL`, `N8N_WEBHOOK_SECRET`, `APP_BASE_URL`, `N8N_AUTO_QUALIFY` | **Verified** end to end against a real n8n 2.35.7 instance (see [WORKFLOWS.md](WORKFLOWS.md)) |
| HubSpot | CRM contact sync | `HUBSPOT_ACCESS_TOKEN` | Phase 6 |
| Clay / Apollo | Enrichment / sourcing | `CLAY_API_KEY`, `APOLLO_API_KEY` | Deferred until API access exists |

## AI providers

All AI calls go through `src/server/ai` (server-only; keys never reach the browser):

- **Provider abstraction:** `AiProvider.complete()` is implemented by `OpenAiProvider`, `GeminiProvider` and `MockProvider`. Business code (qualification, outreach) calls `generateStructured()` and never a provider directly.
- **Default and fallback:** `AI_PROVIDER` picks the default; `AI_FALLBACK_PROVIDER` is tried on outages (timeout, 429, 5xx). Auth errors, refusals and bad requests are **not** hidden behind a fallback. The lead page lets you choose any configured provider per run.
- **Structured output:** each request carries a JSON Schema generated from the Zod contract (`src/lib/qualification.ts`, `src/lib/outreach.ts`). OpenAI uses `response_format: json_schema` (strict); Gemini uses `responseMimeType: application/json` + `responseJsonSchema`.
- **Validation:** every response is parsed and validated with Zod. Invalid output gets one repair attempt (the validation errors are sent back); still invalid → error, nothing saved.
- **Timeouts:** `AI_TIMEOUT_MS` (default 30 s) per call.
- **Logging:** each call logs `{ task, provider, model, latencyMs, usage, outcome }` (never prompts or keys). Token usage and latency are also stored in the activity record of each qualification and draft.
- **Models:** `OPENAI_MODEL` (default `gpt-5.6`) and `GEMINI_MODEL` (default `gemini-3.5-flash`). These defaults could not be confirmed against the providers' model lists from the build environment, so check them and override if needed.
- **Privacy:** prompts include the lead's name, title, location, email **domain** (not the address), notes and company facts. Phone numbers and full email addresses are not sent.

### Verifying live

```bash
# .env.local: OPENAI_API_KEY=… and/or GEMINI_API_KEY=…
npm run ai:smoke            # one realistic qualification per configured provider
npm run ai:smoke -- gemini  # one provider
```

The script prints the validated score, criteria, missing information, latency and token usage. It also warns if the model treated missing data as a match.

## Qualification thresholds

`QUALIFICATION_THRESHOLDS="80,60,40"` → High fit 80–100, Potential fit 60–79, Low fit 40–59, Poor fit 0–39. They're configurable prioritization rules, not guarantees of buying intent. The app computes the category from the score; the AI never chooses it.
