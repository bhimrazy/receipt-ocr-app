import { toNextJsHandler } from "better-auth/next-js";
import { NextResponse } from "next/server";
import { auth, authEnabled } from "@/lib/auth";
import { isRoutineAuthRequest } from "@/lib/auth-routine";
import { jsonError, withRequestEvent } from "@/lib/http";
import { readCapped } from "@/lib/json-body";
import type { WideEvent } from "@/lib/log";

const handler = toNextJsHandler(auth);
const ROUTE = "/api/auth/[...all]";
/** Credentials, a passkey response or a few profile fields; nothing uploads through here. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * The endpoint's first path segment (`sign-in`, `get-session`), never the
 * rest: later segments can be reset tokens and the query an OAuth code.
 */
function annotate(request: Request, event: WideEvent) {
  const segment = new URL(request.url).pathname.split("/")[3];
  if (segment && /^[a-z0-9-]{1,40}$/.test(segment)) event.action = segment;
}

function notConfigured() {
  return NextResponse.json({ error: "Sign-in isn't available right now." }, { status: 503 });
}

/** Better Auth reads the whole body before any check, so it only gets one already within the limit. */
async function capped(request: Request): Promise<Request | Response> {
  if (Number(request.headers.get("content-length") ?? "") > MAX_BODY_BYTES) {
    return jsonError(413, "Request body too large");
  }
  let bytes: Uint8Array | null;
  try {
    bytes = await readCapped(request, MAX_BODY_BYTES);
  } catch {
    return jsonError(400, "Invalid request body");
  }
  if (!bytes) return jsonError(413, "Request body too large");
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
    body: bytes.byteLength > 0 ? new Uint8Array(bytes) : null,
  });
}

export const GET = withRequestEvent(
  { event: "auth.request", route: ROUTE, routine: isRoutineAuthRequest },
  (request, _context, event) => {
    annotate(request, event);
    if (!authEnabled) return notConfigured();
    return handler.GET(request);
  },
);

// Rate-limited sign-ins, sign-ups and resets are the credential-stuffing signal: never sampled.
export const POST = withRequestEvent(
  {
    event: "auth.request",
    route: ROUTE,
    routine: isRoutineAuthRequest,
    keepRateLimited: true,
  },
  async (request, _context, event) => {
    annotate(request, event);
    if (!authEnabled) return notConfigured();
    const body = await capped(request);
    return body instanceof Response ? body : handler.POST(body);
  },
);
