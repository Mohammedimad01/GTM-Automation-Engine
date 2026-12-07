/** Browser-side helper for calling our JSON API with consistent error handling. */

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

type RequestOptions = { method?: "GET" | "POST" | "PATCH" | "DELETE"; json?: unknown; formData?: FormData; signal?: AbortSignal; headers?: Record<string, string> };

export async function apiRequest<T>(url: string, { method = "GET", json, formData, signal, headers }: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      signal,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : formData,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiClientError("Network error: could not reach the server.", 0);
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: { message?: string; fields?: Record<string, string> } }
    | null;

  if (!response.ok) {
    throw new ApiClientError(
      payload?.error?.message ?? `Request failed (${response.status})`,
      response.status,
      payload?.error?.fields ?? {},
    );
  }
  return payload?.data as T;
}
