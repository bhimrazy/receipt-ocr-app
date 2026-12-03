export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

export const OFFLINE_MESSAGE = "Couldn't reach the server. Check your connection and try again.";

/**
 * A JSON request from the browser to one of our routes. Never throws: a refusal gives the
 * route's `error` (else `fallback`), and a network failure gives OFFLINE_MESSAGE.
 */
export async function apiRequest<T>(
  url: string,
  method: string,
  body?: unknown,
  fallback = "Something went wrong. Try again.",
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok) return { ok: false, error: json?.error ?? fallback };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, error: OFFLINE_MESSAGE };
  }
}

/** The error code `settle` gives when a call never reached the server. */
export const NETWORK_ERROR = "NETWORK_ERROR";

export type NetworkFailure = {
  data: null;
  error: { code: typeof NETWORK_ERROR; message: string; status: 0; statusText: "" };
};

/**
 * Awaits a Better Auth client call (or anything shaped `{ data, error }`). Better Fetch throws on
 * a network failure instead of returning `{ error }`, so this turns the throw into that shape:
 * callers keep one error path, and their pending state always clears.
 */
export async function settle<T>(call: Promise<T>): Promise<T | NetworkFailure> {
  try {
    return await call;
  } catch {
    return {
      data: null,
      error: { code: NETWORK_ERROR, message: OFFLINE_MESSAGE, status: 0, statusText: "" },
    };
  }
}

/**
 * Awaits a server action that answers a refusal with `{ ok: false, error }`. A server action
 * rejects when the request fails, so this gives that throw the same shape.
 */
export async function settleAction<T>(call: Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await call;
  } catch {
    return { ok: false, error: OFFLINE_MESSAGE };
  }
}
