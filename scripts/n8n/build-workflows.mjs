/**
 * Generates the importable n8n workflow files in /n8n from one definition.
 * Usage: npm run n8n:build   (optionally APP_URL=https://your-app.example npm run n8n:build)
 *
 * Security model (see docs/WORKFLOWS.md):
 * - App → n8n webhook: n8n "Header Auth" credential (X-GTM-Webhook-Token = N8N_WEBHOOK_SECRET).
 * - n8n → app "Start Run": credential "GTM app API" (Authorization: Bearer N8N_WEBHOOK_SECRET).
 * - Every later step: Authorization: Bearer <per-run token> returned by Start Run (scoped to one run, expires in 30 min).
 * - The app URL is a fixed constant in "Validate Input": payloads can't redirect n8n (and its credentials) elsewhere.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP_URL = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const OUT = process.env.N8N_OUT ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "n8n");

const CRED_WEBHOOK = { httpHeaderAuth: { id: "gtmWebhookHeaderAuth", name: "GTM → n8n webhook token" } };
const CRED_APP_API = { httpHeaderAuth: { id: "gtmAppApiHeaderAuth", name: "n8n → GTM app API" } };
const RETRY = { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 };
const v = (node) => `$('${node}').item.json`;
const runToken = `=Bearer {{ ${v("Start Run")}.data.runToken }}`;
const runUrl = (path) => `={{ ${v("Validate Input")}.appUrl }}/api/automation/runs/{{ ${v("Start Run")}.data.runId }}${path}`;

let nodeIndex = 0;
const id = (name) => `gtm-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
function node(name, type, typeVersion, parameters, extra = {}) {
  const { y = 300, ...rest } = extra;
  const x = 220 * nodeIndex++;
  return { id: id(name), name, type, typeVersion, position: [x, y], parameters, ...rest };
}

const validateInputCode = (workflow) => `// Validate the webhook payload. Runs before anything touches the app.
const APP_URL = '${APP_URL}'; // ← set to your app's public URL (must match APP_BASE_URL in the app)
const body = $input.first().json.body ?? {};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!UUID.test(String(body.leadId ?? ''))) throw new Error('leadId (UUID) is required');
if (body.runId != null && !UUID.test(String(body.runId))) throw new Error('runId must be a UUID');
if (body.workflow != null && body.workflow !== '${workflow}') throw new Error('This webhook only runs the ${workflow} workflow');
// Never let a payload redirect n8n (and its credentials) to another host.
if (body.callbackBaseUrl && String(body.callbackBaseUrl).replace(/\\/+$/, '') !== APP_URL) {
  throw new Error('callbackBaseUrl does not match the configured APP_URL');
}
const params = typeof body.params === 'object' && body.params !== null ? body.params : {};
return [{ json: {
  appUrl: APP_URL,
  leadId: body.leadId,
  runId: body.runId ?? null,
  // External triggers should send a stable idempotencyKey (e.g. the CRM event id) so retries don't run twice.
  idempotencyKey: body.runId ? null : String(body.idempotencyKey ?? 'n8n-' + $execution.id),
  params,
} }];`;

const startRun = (workflow) =>
  node(
    "Start Run",
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "POST",
      url: `={{ ${v("Validate Input")}.appUrl }}/api/automation/runs`,
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      sendBody: true,
      specifyBody: "json",
      jsonBody: `={{ JSON.stringify({ workflow: '${workflow}', leadId: ${v("Validate Input")}.leadId, runId: ${v("Validate Input")}.runId ?? undefined, idempotencyKey: ${v("Validate Input")}.idempotencyKey ?? undefined, n8nExecutionId: String($execution.id), params: ${v("Validate Input")}.params }) }}`,
      options: { timeout: 30000 },
    },
    { credentials: CRED_APP_API, onError: "continueErrorOutput", ...RETRY },
  );

const step = (name, method, path, extraParams = {}) =>
  node(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method,
      url: runUrl(path),
      sendHeaders: true,
      headerParameters: { parameters: [{ name: "Authorization", value: runToken }] },
      ...extraParams,
      options: { timeout: 120000 },
    },
    { onError: "continueErrorOutput", ...RETRY },
  );

const duplicateCheck = () =>
  node(
    "Duplicate?",
    "n8n-nodes-base.if",
    2,
    {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose" },
        conditions: [
          {
            id: "replay-check",
            leftValue: "={{ $json.data.replay }}",
            rightValue: true,
            operator: { type: "boolean", operation: "true", singleValue: true },
          },
        ],
        combinator: "and",
      },
      options: {},
    },
  );

const respond = (name, code, bodyExpr) =>
  node(name, "n8n-nodes-base.respondToWebhook", 1.1, { respondWith: "json", responseBody: `={{ JSON.stringify(${bodyExpr}) }}`, options: { responseCode: code } }, { y: code >= 400 ? 560 : 300 });

const reportFailure = () =>
  node(
    "Report Failure",
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "POST",
      url: runUrl("/complete"),
      sendHeaders: true,
      headerParameters: { parameters: [{ name: "Authorization", value: runToken }] },
      sendBody: true,
      specifyBody: "json",
      jsonBody:
        "={{ JSON.stringify({ status: 'failed', failedStep: $prevNode.name, n8nExecutionId: String($execution.id), error: String(($json.error && ($json.error.message || $json.error.description)) || $json.message || 'Unknown error').slice(0, 1500) }) }}",
      options: { timeout: 30000 },
    },
    { onError: "continueRegularOutput", ...RETRY, y: 560 },
  );

const sticky = (name, content, x, y, width = 420, height = 220) => ({
  id: id(name),
  name,
  type: "n8n-nodes-base.stickyNote",
  typeVersion: 1,
  position: [x, y],
  parameters: { content, width, height },
});

function connect(pairs) {
  const connections = {};
  for (const [from, outputs] of Object.entries(pairs)) {
    connections[from] = { main: outputs.map((targets) => (targets ?? []).map((t) => ({ node: t, type: "main", index: 0 }))) };
  }
  return connections;
}

function workflow({ name, key, path, nodes, connections, notes }) {
  return {
    name,
    nodes: [...nodes, ...notes],
    connections,
    active: false,
    settings: { executionOrder: "v1", saveDataErrorExecution: "all", saveDataSuccessExecution: "all", saveManualExecutions: true },
    pinData: {},
    meta: { templateCredsSetupCompleted: false },
    tags: [],
    versionId: `gtm-${key}-v1`,
    id: `gtm${key.replace(/_/g, "")}`,
    // Not part of n8n's format: a reminder for humans opening the file.
    _readme: `Import into n8n, assign the two credentials, set APP_URL in "Validate Input", then activate. Webhook path: /webhook/${path}. See docs/WORKFLOWS.md.`,
  };
}

function buildQualification() {
  nodeIndex = 0;
  const nodes = [
    node("Webhook", "n8n-nodes-base.webhook", 2, { httpMethod: "POST", path: "gtm-lead-qualification", authentication: "headerAuth", responseMode: "responseNode", options: {} }, { credentials: CRED_WEBHOOK, webhookId: "gtm-lead-qualification" }),
    node("Validate Input", "n8n-nodes-base.code", 2, { jsCode: validateInputCode("lead_qualification") }, { onError: "continueErrorOutput" }),
    startRun("lead_qualification"),
    duplicateCheck(),
    step("Retrieve Lead Details", "GET", "/context?part=lead"),
    step("Retrieve Active ICP", "GET", "/context?part=icp"),
    step("AI Qualification", "POST", "/qualify"),
    node(
      "Validate AI Result",
      "n8n-nodes-base.code",
      2,
      {
        jsCode: `// Defense in depth: the app validated the AI output; check the contract again before reporting success.
const r = $input.first().json.data ?? {};
if (!Number.isInteger(r.score) || r.score < 0 || r.score > 100) throw new Error('Invalid AI result: score must be an integer 0-100');
if (!['high_fit', 'medium_fit', 'low_fit', 'not_a_fit'].includes(r.category)) throw new Error('Invalid AI result: unknown category');
if (!r.qualificationResultId) throw new Error('Invalid AI result: missing qualificationResultId');
return [{ json: r }];`,
      },
      { onError: "continueErrorOutput" },
    ),
    node(
      "Report Success",
      "n8n-nodes-base.httpRequest",
      4.2,
      {
        method: "POST",
        url: runUrl("/complete"),
        sendHeaders: true,
        headerParameters: { parameters: [{ name: "Authorization", value: runToken }] },
        sendBody: true,
        specifyBody: "json",
        jsonBody: `={{ JSON.stringify({ status: 'succeeded', n8nExecutionId: String($execution.id), summary: { score: ${v("Validate AI Result")}.score, category: ${v("Validate AI Result")}.category, qualificationResultId: ${v("Validate AI Result")}.qualificationResultId, replay: ${v("Validate AI Result")}.replay } }) }}`,
        options: { timeout: 30000 },
      },
      { onError: "continueErrorOutput", ...RETRY },
    ),
    respond("Respond: Result", 200, `{ runId: ${v("Start Run")}.data.runId, status: 'succeeded', ...${v("Validate AI Result")} }`),
    respond("Respond: Duplicate", 200, `{ duplicate: true, runId: $json.data.runId, status: $json.data.status, message: 'This run was already started; nothing was processed twice.' }`),
    respond("Respond: Invalid Input", 400, `{ status: 'rejected', error: String(($json.error && ($json.error.message || $json.error)) || 'Invalid input') }`),
    reportFailure(),
    respond("Respond: Failed", 502, `{ status: 'failed', error: 'The workflow failed; the failure was reported to the app. See the Automation Center for details.' }`),
  ];
  const connections = connect({
    Webhook: [["Validate Input"]],
    "Validate Input": [["Start Run"], ["Respond: Invalid Input"]],
    "Start Run": [["Duplicate?"], ["Respond: Failed"]],
    "Duplicate?": [["Respond: Duplicate"], ["Retrieve Lead Details"]],
    "Retrieve Lead Details": [["Retrieve Active ICP"], ["Report Failure"]],
    "Retrieve Active ICP": [["AI Qualification"], ["Report Failure"]],
    "AI Qualification": [["Validate AI Result"], ["Report Failure"]],
    "Validate AI Result": [["Report Success"], ["Report Failure"]],
    "Report Success": [["Respond: Result"], ["Respond: Failed"]],
    "Report Failure": [["Respond: Failed"]],
  });
  const notes = [
    sticky(
      "Note: Lead Qualification",
      "## Automated Lead Qualification\nNew Lead → Webhook → Validate Input → Retrieve Lead Details → Retrieve Active ICP → **AI Qualification** → Validate AI Result → Return Result.\n\n**AI Qualification** calls the app, which runs the AI, validates the JSON, **saves the qualification, updates the lead status and logs the activity in one database transaction**.\n\nEvery step is idempotent: retries and duplicate deliveries never qualify a lead twice.",
      0,
      0,
      620,
      260,
    ),
  ];
  return workflow({ name: "GTM · Automated Lead Qualification", key: "lead_qualification", path: "gtm-lead-qualification", nodes, connections, notes });
}

function buildOutreach() {
  nodeIndex = 0;
  const nodes = [
    node("Webhook", "n8n-nodes-base.webhook", 2, { httpMethod: "POST", path: "gtm-outreach-generation", authentication: "headerAuth", responseMode: "responseNode", options: {} }, { credentials: CRED_WEBHOOK, webhookId: "gtm-outreach-generation" }),
    node("Validate Input", "n8n-nodes-base.code", 2, { jsCode: validateInputCode("outreach_generation") }, { onError: "continueErrorOutput" }),
    startRun("outreach_generation"),
    duplicateCheck(),
    step("Retrieve Prospect Details", "GET", "/context?part=lead"),
    step("Retrieve Qualification Result", "GET", "/context?part=qualification"),
    step("Generate Outreach Draft", "POST", "/outreach", {
      sendBody: true,
      specifyBody: "json",
      jsonBody: `={{ JSON.stringify(${v("Validate Input")}.params || {}) }}`,
    }),
    node(
      "Notify Application",
      "n8n-nodes-base.httpRequest",
      4.2,
      {
        method: "POST",
        url: runUrl("/complete"),
        sendHeaders: true,
        headerParameters: { parameters: [{ name: "Authorization", value: runToken }] },
        sendBody: true,
        specifyBody: "json",
        jsonBody: `={{ JSON.stringify({ status: 'succeeded', n8nExecutionId: String($execution.id), summary: { draftId: ${v("Generate Outreach Draft")}.data.draftId, channel: ${v("Generate Outreach Draft")}.data.channel, version: ${v("Generate Outreach Draft")}.data.version, awaitingApproval: true } }) }}`,
        options: { timeout: 30000 },
      },
      { onError: "continueErrorOutput", ...RETRY },
    ),
    respond(
      "Respond: Awaiting Human Approval",
      200,
      `{ runId: ${v("Start Run")}.data.runId, status: 'awaiting_approval', draftId: ${v("Generate Outreach Draft")}.data.draftId, channel: ${v("Generate Outreach Draft")}.data.channel, message: 'Draft saved in the app. A person must review and approve it; nothing is sent automatically.' }`,
    ),
    respond("Respond: Duplicate", 200, `{ duplicate: true, runId: $json.data.runId, status: $json.data.status, message: 'This run was already started; nothing was processed twice.' }`),
    respond("Respond: Invalid Input", 400, `{ status: 'rejected', error: String(($json.error && ($json.error.message || $json.error)) || 'Invalid input') }`),
    reportFailure(),
    respond("Respond: Failed", 502, `{ status: 'failed', error: 'The workflow failed; the failure was reported to the app. See the Automation Center for details.' }`),
  ];
  const connections = connect({
    Webhook: [["Validate Input"]],
    "Validate Input": [["Start Run"], ["Respond: Invalid Input"]],
    "Start Run": [["Duplicate?"], ["Respond: Failed"]],
    "Duplicate?": [["Respond: Duplicate"], ["Retrieve Prospect Details"]],
    "Retrieve Prospect Details": [["Retrieve Qualification Result"], ["Report Failure"]],
    "Retrieve Qualification Result": [["Generate Outreach Draft"], ["Report Failure"]],
    "Generate Outreach Draft": [["Notify Application"], ["Report Failure"]],
    "Notify Application": [["Respond: Awaiting Human Approval"], ["Respond: Failed"]],
    "Report Failure": [["Respond: Failed"]],
  });
  const notes = [
    sticky(
      "Note: Outreach Generation",
      "## Personalized Outreach Generation\nQualified Lead → Webhook → Retrieve Prospect Details → Retrieve Qualification Result → **AI Personalization + Save Draft** → Notify Application → **Await Human Approval**.\n\nThe draft is saved with status **draft**. Approval happens in the app (Outreach page). This workflow never sends messages.",
      0,
      0,
      620,
      240,
    ),
  ];
  return workflow({ name: "GTM · Personalized Outreach Generation", key: "outreach_generation", path: "gtm-outreach-generation", nodes, connections, notes });
}

mkdirSync(OUT, { recursive: true });
for (const [file, wf] of [
  ["lead-qualification.workflow.json", buildQualification()],
  ["outreach-generation.workflow.json", buildOutreach()],
]) {
  writeFileSync(join(OUT, file), JSON.stringify(wf, null, 2) + "\n");
  console.log(`wrote n8n/${file} (${wf.nodes.length} nodes, APP_URL=${APP_URL})`);
}
