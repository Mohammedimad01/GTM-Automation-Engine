import "server-only";

import { redactSecrets } from "@/lib/redact";

import { AiProviderError, type FetchLike } from "./types";

/** POST JSON to an AI API and map HTTP/network failures to AiProviderError kinds. */
export async function postJson(
  provider: string,
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  } catch (error) {
    if (signal.aborted) throw new AiProviderError(provider, "timeout", `${provider} did not respond in time`);
    throw new AiProviderError(provider, "unavailable", `Could not reach ${provider}: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
  }

  const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!response.ok) {
    const detail = redactSecrets(payload?.error?.message ?? response.statusText).slice(0, 300);
    const kind =
      response.status === 401 || response.status === 403
        ? "auth"
        : response.status === 429
          ? "rate_limit"
          : response.status >= 500
            ? "unavailable"
            : "bad_request";
    throw new AiProviderError(provider, kind, `${provider} returned HTTP ${response.status}: ${detail}`);
  }
  return payload;
}
