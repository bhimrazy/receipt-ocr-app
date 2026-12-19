import { createHmac, randomUUID } from "node:crypto";
import { hitRateLimit } from "@receipt-ocr/core";
import { interestAnswerSchema, type InterestSurface } from "@receipt-ocr/core/interest";
import { NextResponse } from "next/server";
import { newsletterSecrets } from "@/lib/env";
import { clientIp, crossOriginResponse, withRequestEvent } from "@/lib/http";
import { MAX_FORM_JSON_BYTES, readCapped } from "@/lib/json-body";
import type { WideEvent } from "@/lib/log";
import { runtime } from "@/lib/runtime";

/** Per client network, as the newsletter form; the IP is never logged and never stored as is. */
const RATE_LIMIT = { windowMs: 10 * 60_000, max: 5 };

// Fallback when no signing secret is set: a salt that lives only in this process.
const processSalt = randomUUID();

/**
 * The limiter key stored in `app_rate_limits`: an HMAC of the IP and the UTC day, so the table
 * holds no address, and a leaked row can't be reversed or followed to another day.
 */
function limiterKey(ip: string | null): string {
  const secret = newsletterSecrets()[0] ?? processSalt;
  const day = new Date().toISOString().slice(0, 10);
  return `interest:${createHmac("sha256", secret)
    .update(`${day}:${ip ?? "unknown"}`)
    .digest("hex")}`;
}

/** Where a form post without JavaScript lands; the page shows the matching `:target` note. */
const SURFACE_PATH: Record<InterestSurface, string> = { pricing: "/pricing" };

// Not routine: production's log sampling must never drop an answer.
export const POST = withRequestEvent({ event: "interest.answer", route: "/api/interest" }, answer);

/**
 * Records one anonymous answer as this request's wide event (`interest`), nothing else: no
 * database row, no analytics event and no caller ids, even for a signed-in visitor. Takes JSON
 * from the page's script, or the plain form post when the script hasn't run.
 */
async function answer(request: Request, _context: unknown, event: WideEvent) {
  const form = (request.headers.get("content-type") ?? "").startsWith(
    "application/x-www-form-urlencoded",
  );
  const reply = (status: number, error?: string, surface: InterestSurface = "pricing") => {
    // A form post is always answered 303; a failed one keeps its cause (400, 429) in the log.
    event.status_code = form && status === 200 ? 303 : status;
    if (form) {
      const note =
        status === 200
          ? "interest-thanks"
          : status === 429
            ? "interest-limited"
            : "interest-failed";
      return new Response(null, {
        status: 303,
        headers: { Location: `${SURFACE_PATH[surface]}#${note}` },
      });
    }
    return status === 200
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error }, { status });
  };

  const forbidden = crossOriginResponse(request);
  if (forbidden) {
    event.status_code = 403;
    event.outcome = "cross_origin";
    return forbidden;
  }

  const limit = await runtime.runPromise(
    hitRateLimit(limiterKey(clientIp(request)), RATE_LIMIT.windowMs, RATE_LIMIT.max),
  );
  if (!limit.allowed) {
    event.outcome = "rate_limited";
    const response = reply(
      429,
      `Too many answers from this network. Try again in ${RATE_LIMIT.windowMs / 60_000} minutes.`,
    );
    response.headers.set("Retry-After", String(limit.retryAfterSeconds));
    return response;
  }

  const body = await readBody(request, form);
  if (body === "too_large") {
    event.outcome = "too_large";
    return reply(413, "Request body too large");
  }
  if (body === null) {
    event.outcome = "invalid_body";
    return reply(400, "Invalid request body");
  }

  const { company, ...fields } = body;
  // Humans never see the honeypot; bots fill it. Pretend success.
  if (typeof company === "string" && company.trim() !== "") {
    event.outcome = "honeypot_dropped";
    return reply(200);
  }

  const parsed = interestAnswerSchema.safeParse(fields);
  if (!parsed.success) {
    event.outcome = "invalid_answer";
    return reply(400, "Pick one of the answers shown");
  }
  event.interest = parsed.data;
  event.outcome = "success";
  return reply(200, undefined, parsed.data.surface);
}

/** The body as a flat record, `too_large` past the cap, or null when unreadable. */
async function readBody(
  request: Request,
  form: boolean,
): Promise<Record<string, unknown> | "too_large" | null> {
  if (Number(request.headers.get("content-length") ?? "") > MAX_FORM_JSON_BYTES) {
    return "too_large";
  }
  let text: string;
  try {
    const bytes = await readCapped(request, MAX_FORM_JSON_BYTES);
    if (!bytes) return "too_large";
    text = new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
  if (form) {
    const params = new URLSearchParams(text);
    // A repeated key is not a form we render; keep it from collapsing to one value silently.
    const keys = [...params.keys()];
    if (new Set(keys).size !== keys.length) return null;
    return Object.fromEntries(params);
  }
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
