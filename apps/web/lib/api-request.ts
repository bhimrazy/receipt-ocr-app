import { reportCaughtError } from "./telemetry/client-errors";

export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; error: string; code?: string; kind?: string };

export const OFFLINE_MESSAGE = "Couldn't reach the server. Check your connection and try again.";
export const UNEXPECTED_MESSAGE = "Something went wrong. Try again.";

/**
 * A JSON request from the browser to one of our routes. Never throws: a refusal gives the
 * route's `error` (else `fallback`) and its `code` and `kind` if it has them, and a throw reads as `settle`'s does.
 */
export async function apiRequest<T>(
  url: string,
  method: string,
  body?: unknown,
  fallback = UNEXPECTED_MESSAGE,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as
      (T & { error?: string; code?: string; kind?: string }) | null;
    if (!res.ok)
      return { ok: false, error: json?.error ?? fallback, code: json?.code, kind: json?.kind };
    return { ok: true, data: json as T };
  } catch (error) {
    return { ok: false, error: thrownMessage(error).message };
  }
}

/** The error codes `settle` gives when a call throws instead of answering. */
export const NETWORK_ERROR = "NETWORK_ERROR";
export const UNEXPECTED_ERROR = "UNEXPECTED_ERROR";

export type ThrownFailure = {
  data: null;
  error: {
    code: typeof NETWORK_ERROR | typeof UNEXPECTED_ERROR;
    message: string;
    status: 0;
    statusText: "";
  };
};

// What fetch rejects with when the request never got an answer: Chromium, Firefox, Safari, undici.
const FETCH_FAILURE =
  /failed to fetch|networkerror|load failed|fetch failed|network request failed|connection was lost|appears to be offline/i;

/** A request that never reached the server, as opposed to a bug or an odd answer. */
export function isNetworkFailure(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return error instanceof TypeError && FETCH_FAILURE.test(error.message);
}

/** The copy for a throw: the connection message for a network failure, else a generic one that is reported. */
function thrownMessage(error: unknown): { network: boolean; message: string } {
  if (isNetworkFailure(error)) return { network: true, message: OFFLINE_MESSAGE };
  reportCaughtError(error);
  return { network: false, message: UNEXPECTED_MESSAGE };
}

/**
 * Awaits a Better Auth client call (or anything shaped `{ data, error }`). Better Fetch throws on
 * a network failure instead of returning `{ error }`, so this turns a throw into that shape:
 * callers keep one error path, and their pending state always clears. Only a network failure
 * reads as offline; anything else is reported and gets the generic message.
 */
export async function settle<T>(call: Promise<T>): Promise<T | ThrownFailure> {
  try {
    return await call;
  } catch (error) {
    const { network, message } = thrownMessage(error);
    return {
      data: null,
      error: {
        code: network ? NETWORK_ERROR : UNEXPECTED_ERROR,
        message,
        status: 0,
        statusText: "",
      },
    };
  }
}

/**
 * Awaits a server action that answers a refusal with `{ ok: false, error }`, giving a throw the
 * same shape (see `settle` for which throws read as offline).
 */
export async function settleAction<T>(call: Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await call;
  } catch (error) {
    return { ok: false, error: thrownMessage(error).message };
  }
}
