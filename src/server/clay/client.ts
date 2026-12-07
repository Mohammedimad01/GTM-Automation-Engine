import "server-only";

import { getServerEnv } from "@/lib/env";
import { redactSecrets } from "@/lib/redact";

/**
 * Clay Public API client (https://developers.clay.com).
 * - Auth: `clay-api-key` header (server-side only; never sent to the browser).
 * - Credit safety: POST /routines/{id}/run is retried ONLY on 429 (Clay
 *   rejected it, so nothing ran). Never on 5xx or network errors, where the run
 *   might have started and a retry could spend credits twice.
 * - Reads (GET) retry on 429 (honoring Retry-After), 5xx and network errors.
 * - Paces requests (Clay allows ~300/min per workspace; spikes can 429).
 */

export const CLAY_DEFAULT_BASE_URL = "https://api.clay.com/public/v0";

export type ClayErrorKind = "not_configured" | "auth" | "rate_limit" | "not_found" | "validation" | "unavailable" | "timeout";

export class ClayError extends Error {
  constructor(
    readonly kind: ClayErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ClayError";
  }
}

export type ClayItemResult = { id: string; status: "complete" | "failed" | string; result?: Record<string, unknown>; error?: { message: string } };
export type ClayRunResults = { routineRunId: string; status: "in_progress" | "complete" | string; total: number; finished: number; data: ClayItemResult[] };
export type ClayBalance = { balance: number; actionExecutionBalance: number | null };

type ClientOptions = { apiKey: string; baseUrl?: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; minIntervalMs?: number };

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ClayClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly minIntervalMs: number;
  private nextSlot = 0;

  constructor(private readonly opts: ClientOptions) {
    this.baseUrl = (opts.baseUrl ?? CLAY_DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? defaultSleep;
    this.minIntervalMs = opts.minIntervalMs ?? 250;
  }

  /** Spread requests out (simple per-process pacing). */
  private async pace() {
    const now = Date.now();
    const wait = Math.max(0, this.nextSlot - now);
    this.nextSlot = Math.max(now, this.nextSlot) + this.minIntervalMs;
    if (wait) await this.sleep(wait);
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const maxAttempts = 4;
    let lastError: ClayError | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await this.pace();
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method,
          headers: { "clay-api-key": this.opts.apiKey, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        lastError = new ClayError(timedOut ? "timeout" : "unavailable", `Could not reach Clay: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
        if (method === "POST") throw lastError; // the run may have started: never retry (credits)
        await this.sleep(1000 * 2 ** (attempt - 1));
        continue;
      }

      const payload = (await response.json().catch(() => ({}))) as T & { message?: string };
      if (response.ok || response.status === 202) return { status: response.status, data: payload };

      const message = redactSecrets(String(payload?.message ?? response.statusText)).slice(0, 300);
      if (response.status === 429) {
        lastError = new ClayError("rate_limit", `Clay rate limit reached: ${message}`, 429);
        const retryAfter = Number(response.headers.get("retry-after"));
        await this.sleep(Math.min(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * attempt, 30_000));
        continue; // safe for POST too: a 429 means Clay did not run anything
      }
      if (response.status >= 500) {
        lastError = new ClayError("unavailable", `Clay error ${response.status}: ${message}`, response.status);
        if (method === "POST") throw lastError;
        await this.sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      const kind: ClayErrorKind = response.status === 401 || response.status === 403 ? "auth" : response.status === 404 ? "not_found" : "validation";
      throw new ClayError(kind, `Clay ${response.status}: ${message}`, response.status);
    }
    throw lastError ?? new ClayError("unavailable", "Clay request failed");
  }

  async me(): Promise<{ workspaceId: string | null }> {
    const { data } = await this.request<{ workspace?: { id?: string } }>("GET", "/me");
    return { workspaceId: data.workspace?.id ?? null };
  }

  /** Reading balances does not consume credits. */
  async creditBalance(): Promise<ClayBalance> {
    const { data } = await this.request<{ balance?: number; action_execution_balance?: number }>("GET", "/credits/balance");
    if (typeof data.balance !== "number") throw new ClayError("unavailable", "Clay returned no credit balance");
    return { balance: data.balance, actionExecutionBalance: typeof data.action_execution_balance === "number" ? data.action_execution_balance : null };
  }

  /** Start an async run for 1–100 items. Spends credits. */
  async startRun(routineId: string, items: { id: string; inputs: Record<string, unknown> }[]): Promise<string> {
    if (items.length < 1 || items.length > 100) throw new ClayError("validation", "A Clay run takes 1–100 items");
    const { data } = await this.request<{ routine_run_id?: string }>("POST", `/routines/${encodeURIComponent(routineId)}/run`, { items });
    if (!data.routine_run_id) throw new ClayError("unavailable", "Clay did not return a run id");
    return data.routine_run_id;
  }

  /** Current status; when complete, all result pages are collected. */
  async getResults(routineRunId: string): Promise<ClayRunResults> {
    const path = `/routines/run/${encodeURIComponent(routineRunId)}/results`;
    type Page = { routine_run_id: string; status: string; total: number; finished: number; data?: ClayItemResult[]; cursor?: string };
    const { status, data } = await this.request<Page>("GET", path);
    const all = [...(data.data ?? [])];
    let cursor = status === 200 ? data.cursor : undefined;
    for (let page = 0; cursor && page < 20; page++) {
      const next = await this.request<Page>("GET", `${path}?cursor=${encodeURIComponent(cursor)}`);
      all.push(...(next.data.data ?? []));
      cursor = next.data.cursor;
    }
    return { routineRunId: data.routine_run_id ?? routineRunId, status: status === 202 ? "in_progress" : data.status, total: data.total ?? 0, finished: data.finished ?? 0, data: all };
  }

  /** Poll until the run is complete or the timeout passes (returns the last in-progress state). */
  async waitForResults(routineRunId: string, { timeoutMs = 60_000, intervalMs = 2_500 } = {}): Promise<ClayRunResults> {
    const deadline = Date.now() + timeoutMs;
    let results = await this.getResults(routineRunId);
    while (results.status === "in_progress" && Date.now() < deadline) {
      await this.sleep(intervalMs);
      results = await this.getResults(routineRunId);
    }
    return results;
  }
}

/** Client from server env; throws a clear error when Clay isn't configured. */
export function createClayClient(): ClayClient {
  const env = getServerEnv();
  if (!env.CLAY_API_KEY) throw new ClayError("not_configured", "Clay is not configured (CLAY_API_KEY is not set)");
  return new ClayClient({ apiKey: env.CLAY_API_KEY, baseUrl: env.CLAY_API_BASE_URL });
}
