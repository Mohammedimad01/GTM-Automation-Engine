import "server-only";

import { and, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import { v5 as uuidv5 } from "uuid";

import { getDb } from "@/db";
import { leads, qualificationResults, workflowExecutions, workflows } from "@/db/schema";
import { leadDisplayName } from "@/lib/display";
import { getServerEnv } from "@/lib/env";
import type { OutreachGenerateInput } from "@/lib/outreach";
import { redactSecrets } from "@/lib/redact";

import { activityInsert } from "../activities";
import { AppError, ConflictError, NotFoundError, ValidationError } from "../errors";
import { getActiveIcp } from "../icp";
import { generateDraft } from "../outreach";
import { qualifyLead } from "../qualification";
import { bearerToken, hashToken, newRunToken, safeEqual } from "./auth";
import { getWorkflow, WORKFLOW_DEFINITIONS, type WorkflowKey } from "./workflows";

/** Namespace for deterministic run ids: same workspace + workflow + idempotency key → same run id. */
const RUN_ID_NAMESPACE = "8b6f1f8e-3a52-4c1f-9a43-2c0f5d6e7b91";
/** Run tokens and unfinished runs expire after this long. */
export const RUN_TTL_MS = 30 * 60 * 1000;

export type RunStatus = "pending" | "running" | "succeeded" | "failed";
type StepState = { state: "in_progress" } | { state: "done"; result: Record<string, unknown> };
type RunInput = {
  idempotencyKey: string;
  trigger: "app" | "n8n";
  params: Record<string, unknown>;
  tokenHash?: string | null;
  tokenIssuedAt?: string | null;
};
type RunOutput = { steps?: Record<string, StepState>; result?: Record<string, unknown> };

export type Run = Omit<typeof workflowExecutions.$inferSelect, "input" | "output"> & {
  input: RunInput;
  output: RunOutput | null;
  workspaceId: string;
  workflowKey: WorkflowKey;
  workflowName: string;
  leadName: string | null;
};

function runQuery(extra: SQL[]) {
  return getDb()
    .select({
      run: workflowExecutions,
      workspaceId: workflows.workspaceId,
      workflowKey: workflows.key,
      workflowName: workflows.name,
      leadFirst: leads.firstName,
      leadLast: leads.lastName,
      leadEmail: leads.email,
    })
    .from(workflowExecutions)
    .innerJoin(workflows, eq(workflows.id, workflowExecutions.workflowId))
    .leftJoin(leads, and(eq(leads.id, workflowExecutions.leadId), eq(leads.workspaceId, workflows.workspaceId)))
    .where(and(...extra));
}

type RunRow = Awaited<ReturnType<typeof runQuery>>[number];
const toRun = (r: RunRow): Run => ({
  ...r.run,
  input: r.run.input as RunInput,
  output: (r.run.output as RunOutput | null) ?? null,
  workspaceId: r.workspaceId,
  workflowKey: r.workflowKey as WorkflowKey,
  workflowName: r.workflowName,
  leadName: r.leadFirst || r.leadLast || r.leadEmail ? leadDisplayName({ firstName: r.leadFirst, lastName: r.leadLast, email: r.leadEmail }) : null,
});

/** A run as returned by the API: the token hash is never exposed. */
export function publicRun(run: Run) {
  const { tokenHash, ...input } = run.input;
  return { ...run, input: { ...input, tokenIssued: !!tokenHash } };
}

/** Workspace-scoped read (UI). */
export async function getRun(workspaceId: string, id: string): Promise<Run | null> {
  const [row] = await runQuery([eq(workflowExecutions.id, id), eq(workflows.workspaceId, workspaceId)]).limit(1);
  return row ? toRun(row) : null;
}

/** Unscoped read: only for token-authenticated n8n calls, where the run itself defines the workspace. */
async function getRunById(id: string): Promise<Run | null> {
  const [row] = await runQuery([eq(workflowExecutions.id, id)]).limit(1);
  return row ? toRun(row) : null;
}

export async function listRuns(workspaceId: string, filters: { workflowKey?: WorkflowKey; status?: RunStatus; leadId?: string; limit?: number } = {}): Promise<Run[]> {
  await expireStaleRuns(workspaceId);
  const extra: SQL[] = [eq(workflows.workspaceId, workspaceId)];
  if (filters.workflowKey) extra.push(eq(workflows.key, filters.workflowKey));
  if (filters.status) extra.push(eq(workflowExecutions.status, filters.status));
  if (filters.leadId) extra.push(eq(workflowExecutions.leadId, filters.leadId));
  const rows = await runQuery(extra)
    .orderBy(desc(workflowExecutions.createdAt), desc(workflowExecutions.id))
    .limit(Math.min(filters.limit ?? 50, 200));
  return rows.map(toRun);
}

/** Runs that never reported back are marked failed (so history never shows "running" forever). */
export async function expireStaleRuns(workspaceId: string): Promise<void> {
  const cutoff = new Date(Date.now() - RUN_TTL_MS);
  await getDb()
    .update(workflowExecutions)
    .set({ status: "failed", errorMessage: "Timed out: n8n did not report completion within 30 minutes", finishedAt: new Date() })
    .where(
      and(
        inArray(workflowExecutions.status, ["pending", "running"]),
        lt(workflowExecutions.createdAt, cutoff),
        inArray(workflowExecutions.workflowId, getDb().select({ id: workflows.id }).from(workflows).where(eq(workflows.workspaceId, workspaceId))),
      ),
    );
}

async function assertLeadInWorkspace(workspaceId: string, leadId: string) {
  const [lead] = await getDb()
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
    .limit(1);
  if (!lead) throw new ValidationError("Lead not found in this workspace", { leadId: "Lead not found in this workspace" });
}

type CreateRunArgs = {
  workflowKey: WorkflowKey;
  leadId: string;
  idempotencyKey: string;
  trigger: "app" | "n8n";
  params?: Record<string, unknown>;
  /** n8n-started runs receive their token immediately; app-started runs get it when n8n claims the run. */
  issueToken: boolean;
  n8nExecutionId?: string | null;
};

/**
 * Create a run, or return the existing one for the same idempotency key.
 * The id is derived from (workspace, workflow, key), and the insert is
 * ON CONFLICT (id) DO NOTHING, so duplicates can't create a second run even
 * under concurrency. The primary key enforces it.
 */
export async function createRun(workspaceId: string, args: CreateRunArgs): Promise<{ run: Run; token: string | null; replay: boolean }> {
  await assertLeadInWorkspace(workspaceId, args.leadId);
  const workflow = await getWorkflow(workspaceId, args.workflowKey);
  if (!workflow.isActive) throw new ConflictError(`Workflow "${workflow.name}" is disabled`);

  const id = uuidv5(`${workspaceId}:${args.workflowKey}:${args.idempotencyKey}`, RUN_ID_NAMESPACE);
  const token = args.issueToken ? newRunToken() : null;
  const now = new Date();
  const inserted = await getDb()
    .insert(workflowExecutions)
    .values({
      id,
      workflowId: workflow.id,
      leadId: args.leadId,
      status: token ? "running" : "pending",
      n8nExecutionId: args.n8nExecutionId ?? null,
      startedAt: token ? now : null,
      input: {
        idempotencyKey: args.idempotencyKey,
        trigger: args.trigger,
        params: args.params ?? {},
        tokenHash: token?.hash ?? null,
        tokenIssuedAt: token ? now.toISOString() : null,
      } satisfies RunInput,
    })
    .onConflictDoNothing({ target: workflowExecutions.id })
    .returning({ id: workflowExecutions.id });

  const run = await getRun(workspaceId, id);
  if (!run) throw new ConflictError("Idempotency key already used for a different run");
  return { run, token: inserted.length ? (token?.token ?? null) : null, replay: inserted.length === 0 };
}

/**
 * n8n claims an app-started run and receives its token. A conditional update
 * ("only if no token was issued yet") makes this atomic: a duplicate webhook
 * delivery gets replay=true and must stop.
 */
export async function claimRun(runId: string, expected: { workflowKey: WorkflowKey; leadId: string; n8nExecutionId?: string | null }) {
  const run = await getRunById(runId);
  if (!run) throw new NotFoundError("Run");
  if (run.workflowKey !== expected.workflowKey || run.leadId !== expected.leadId) throw new ConflictError("Run does not match this workflow and lead");
  if (Date.now() - run.createdAt.getTime() > RUN_TTL_MS) throw new AppError(410, "run_expired", "This run has expired");

  const token = newRunToken();
  const now = new Date();
  const claimed = await getDb()
    .update(workflowExecutions)
    .set({
      status: "running",
      startedAt: now,
      n8nExecutionId: expected.n8nExecutionId ?? run.n8nExecutionId,
      input: sql`${workflowExecutions.input} || ${JSON.stringify({ tokenHash: token.hash, tokenIssuedAt: now.toISOString() })}::jsonb`,
    })
    .where(and(eq(workflowExecutions.id, runId), eq(workflowExecutions.status, "pending"), sql`(${workflowExecutions.input} ->> 'tokenHash') is null`))
    .returning({ id: workflowExecutions.id });
  return { run: (await getRunById(runId))!, token: claimed.length ? token.token : null, replay: claimed.length === 0 };
}

/** Authenticate an n8n step call: Bearer <run token>, unexpired, matching the stored hash. */
export async function authenticateRun(request: Request, runId: string): Promise<Run> {
  const token = bearerToken(request);
  const run = token ? await getRunById(runId) : null;
  const expected = run?.input.tokenHash;
  if (!run || !expected || !safeEqual(hashToken(token!), expected)) throw new AppError(401, "unauthorized", "Invalid run token");
  const issued = run.input.tokenIssuedAt ? Date.parse(run.input.tokenIssuedAt) : 0;
  if (Date.now() - issued > RUN_TTL_MS) throw new AppError(401, "token_expired", "Run token expired");
  return run;
}

function assertOpen(run: Run) {
  if (run.status === "succeeded" || run.status === "failed") throw new ConflictError(`Run already ${run.status}`);
}

/** Atomically claim a step; false if another call already claimed or finished it. */
async function claimStep(runId: string, step: string): Promise<boolean> {
  const rows = await getDb()
    .update(workflowExecutions)
    .set({
      output: sql`coalesce(${workflowExecutions.output}, '{}'::jsonb) || jsonb_build_object('steps', coalesce(${workflowExecutions.output} -> 'steps', '{}'::jsonb) || jsonb_build_object(${step}::text, '{"state":"in_progress"}'::jsonb))`,
    })
    .where(and(eq(workflowExecutions.id, runId), sql`(${workflowExecutions.output} -> 'steps' -> ${step}::text) is null`))
    .returning({ id: workflowExecutions.id });
  return rows.length > 0;
}

async function setStep(runId: string, step: string, state: StepState | null) {
  await getDb()
    .update(workflowExecutions)
    .set({
      output:
        state === null
          ? sql`${workflowExecutions.output} #- ${`{steps,${step}}`}::text[]`
          : sql`coalesce(${workflowExecutions.output}, '{}'::jsonb) || jsonb_build_object('steps', coalesce(${workflowExecutions.output} -> 'steps', '{}'::jsonb) || jsonb_build_object(${step}::text, ${JSON.stringify(state)}::jsonb))`,
    })
    .where(eq(workflowExecutions.id, runId));
}

/** Run a step at most once per run. Retries/duplicates get the stored result (replay). */
async function runStepOnce(run: Run, step: string, work: () => Promise<Record<string, unknown>>): Promise<{ replay: boolean } & Record<string, unknown>> {
  assertOpen(run);
  const done = run.output?.steps?.[step];
  if (done?.state === "done") return { replay: true, ...done.result };
  if (!(await claimStep(run.id, step))) {
    const fresh = (await getRunById(run.id))!;
    const state = fresh.output?.steps?.[step];
    if (state?.state === "done") return { replay: true, ...state.result };
    throw new ConflictError(`Step "${step}" is already in progress for this run`);
  }
  try {
    const result = await work();
    await setStep(run.id, step, { state: "done", result });
    return { replay: false, ...result };
  } catch (error) {
    await setStep(run.id, step, null); // release the claim so a retry can try again
    throw error;
  }
}

export async function runQualifyStep(run: Run) {
  return runStepOnce(run, "qualify", async () => {
    const outcome = await qualifyLead(run.workspaceId, run.leadId!, { source: "n8n", executionId: run.id });
    return {
      qualificationResultId: outcome.result.id,
      score: outcome.result.score,
      category: outcome.result.category,
      recommendedAction: outcome.result.recommendedAction,
      missingInformation: outcome.result.missingInformation,
      statusChange: outcome.statusChange,
      provider: outcome.ai.provider,
      model: outcome.ai.model,
      enrichment: outcome.enrichment,
    };
  });
}

async function latestQualification(leadId: string) {
  const [q] = await getDb()
    .select()
    .from(qualificationResults)
    .where(eq(qualificationResults.leadId, leadId))
    .orderBy(desc(qualificationResults.createdAt))
    .limit(1);
  return q ?? null;
}

export async function runOutreachStep(run: Run, request: OutreachGenerateInput) {
  return runStepOnce(run, "outreach", async () => {
    const q = await latestQualification(run.leadId!);
    if (!q) throw new ValidationError("This lead has not been qualified yet. Run the qualification workflow first.");
    if (q.category === "not_a_fit") throw new ValidationError("This lead is a poor ICP fit; outreach was not generated.");
    const draft = await generateDraft(run.workspaceId, run.leadId!, request, { source: "n8n", executionId: run.id });
    return { draftId: draft.id, channel: draft.channel, version: draft.version, status: draft.status, subject: draft.subject, awaitingApproval: true };
  });
}

/** Read-only context for n8n steps, limited to the run's own lead and workspace. */
export async function getRunContext(run: Run, part: "lead" | "icp" | "qualification") {
  if (!run.leadId) throw new NotFoundError("Lead");
  if (part === "lead") {
    const [lead] = await getDb()
      .select({ id: leads.id, firstName: leads.firstName, lastName: leads.lastName, email: leads.email, jobTitle: leads.jobTitle, status: leads.status, icpScore: leads.icpScore, fitCategory: leads.fitCategory })
      .from(leads)
      .where(and(eq(leads.id, run.leadId), eq(leads.workspaceId, run.workspaceId)))
      .limit(1);
    if (!lead) throw new NotFoundError("Lead");
    return { id: lead.id, name: leadDisplayName(lead), jobTitle: lead.jobTitle, status: lead.status, icpScore: lead.icpScore, fitCategory: lead.fitCategory };
  }
  if (part === "icp") {
    const icp = await getActiveIcp(run.workspaceId);
    if (!icp) throw new ValidationError("No active ICP profile in this workspace");
    return { id: icp.id, name: icp.name };
  }
  const q = await latestQualification(run.leadId);
  if (!q) throw new ValidationError("This lead has not been qualified yet");
  return { id: q.id, score: q.score, category: q.category, recommendedAction: q.recommendedAction, createdAt: q.createdAt };
}

/** n8n formats HTTP errors as `422 - "{\"error\":{\"message\":\"…\"}}"`. Turn that into "HTTP 422: …". */
export function readableError(raw: string): string {
  const match = /^(\d{3}) - "?([\s\S]*?)"?$/.exec(raw.trim());
  if (!match) return raw;
  try {
    const body = JSON.parse(match[2].replace(/\\"/g, '"')) as { error?: { message?: string }; message?: string };
    const message = body.error?.message ?? body.message;
    return message ? `HTTP ${match[1]}: ${message}` : raw;
  } catch {
    return raw;
  }
}

/** n8n reports the end of a run (success or failure). Idempotent: a finished run is returned unchanged. */
export async function completeRun(
  run: Run,
  report: { status: "succeeded" | "failed"; error?: string | null; failedStep?: string | null; n8nExecutionId?: string | null; summary?: Record<string, unknown> },
): Promise<Run> {
  if (run.status === "succeeded" || run.status === "failed") return run;
  const finishedAt = new Date();
  const durationMs = finishedAt.getTime() - (run.startedAt ?? run.createdAt).getTime();
  const error =
    report.status === "failed" ? redactSecrets(`${report.failedStep ? `[${report.failedStep}] ` : ""}${readableError(report.error ?? "Unknown error")}`).slice(0, 1000) : null;
  const result = { ...(report.summary ?? {}), steps: Object.fromEntries(Object.entries(run.output?.steps ?? {}).map(([k, v]) => [k, v.state])) };
  const db = getDb();
  await db.batch([
    db
      .update(workflowExecutions)
      .set({
        status: report.status,
        finishedAt,
        durationMs,
        errorMessage: error,
        n8nExecutionId: report.n8nExecutionId ?? run.n8nExecutionId,
        output: sql`coalesce(${workflowExecutions.output}, '{}'::jsonb) || jsonb_build_object('result', ${JSON.stringify(result)}::jsonb)`,
      })
      .where(and(eq(workflowExecutions.id, run.id), inArray(workflowExecutions.status, ["pending", "running"]))),
    activityInsert({
      workspaceId: run.workspaceId,
      leadId: run.leadId,
      type: "workflow_executed",
      description: `Workflow "${run.workflowName}" ${report.status === "succeeded" ? "succeeded" : "failed"}${run.leadName ? ` for "${run.leadName}"` : ""}`,
      metadata: { runId: run.id, workflow: run.workflowKey, status: report.status, durationMs, error, n8nExecutionId: report.n8nExecutionId ?? null },
    }),
  ]);
  return (await getRunById(run.id))!;
}

/** Automation settings needed to call n8n; a clear 503 if anything is missing. */
export function automationConfig() {
  const env = getServerEnv();
  const missing = [
    !env.N8N_WEBHOOK_BASE_URL && "N8N_WEBHOOK_BASE_URL",
    !env.N8N_WEBHOOK_SECRET && "N8N_WEBHOOK_SECRET",
    !env.APP_BASE_URL && "APP_BASE_URL",
  ].filter(Boolean) as string[];
  return missing.length
    ? ({ configured: false, missing } as const)
    : ({ configured: true, baseUrl: env.N8N_WEBHOOK_BASE_URL!.replace(/\/+$/, ""), secret: env.N8N_WEBHOOK_SECRET!, appUrl: env.APP_BASE_URL!.replace(/\/+$/, "") } as const);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * App → n8n: create (or replay) a run, then call the workflow's webhook.
 * - Authenticated with the X-GTM-Webhook-Token header (n8n "Header Auth").
 * - Retries network errors and 5xx up to 3 times with backoff. Safe, because
 *   n8n can claim a run only once and every step is idempotent.
 * - A duplicate trigger (same idempotency key) never calls n8n twice.
 */
export async function triggerWorkflow(
  workspaceId: string,
  workflowKey: WorkflowKey,
  args: { leadId: string; idempotencyKey: string; params?: Record<string, unknown> },
  fetchImpl: typeof fetch = fetch,
): Promise<{ run: Run; replay: boolean; n8nResponse: unknown }> {
  const config = automationConfig();
  if (!config.configured) throw new AppError(503, "automation_not_configured", `n8n is not configured. Missing: ${config.missing.join(", ")}`);

  const { run, replay } = await createRun(workspaceId, { workflowKey, leadId: args.leadId, idempotencyKey: args.idempotencyKey, trigger: "app", params: args.params, issueToken: false });
  if (replay) return { run, replay: true, n8nResponse: null };

  const url = `${config.baseUrl}/${WORKFLOW_DEFINITIONS[workflowKey].webhookPath}`;
  const payload = { runId: run.id, workflow: workflowKey, leadId: args.leadId, params: args.params ?? {}, callbackBaseUrl: config.appUrl };
  let lastError = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-GTM-Webhook-Token": config.secret },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90_000),
      });
      const body = await response.json().catch(() => null);
      if (response.ok) return { run: (await getRun(workspaceId, run.id))!, replay: false, n8nResponse: body };
      lastError = `n8n returned HTTP ${response.status}${body && typeof body === "object" && "message" in body ? `: ${String((body as { message: unknown }).message)}` : ""}`;
      // If n8n already claimed the run, it received the webhook and reports the outcome itself:
      // re-delivering would only produce a duplicate. Only retry deliveries n8n never got.
      const current = (await getRun(workspaceId, run.id))!;
      if (current.status !== "pending") return { run: current, replay: false, n8nResponse: body };
      if (response.status < 500) break; // 4xx (bad path/credentials) won't fix itself
    } catch (error) {
      lastError = `Could not reach n8n: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (attempt < 3) await sleep(attempt * 1000);
  }

  // If n8n never claimed the run, record the failure now; otherwise n8n will report the outcome itself.
  const current = (await getRun(workspaceId, run.id))!;
  const final = current.status === "pending" ? await completeRun(current, { status: "failed", error: lastError, failedStep: "Trigger n8n webhook" }) : current;
  return { run: final, replay: false, n8nResponse: { error: lastError } };
}
